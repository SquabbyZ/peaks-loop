// peaks-exec runs independent commands with bounded OS-level concurrency.
// It accepts a normalized plan JSON from the Node CLI and emits one JSON report.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"
)

const (
	schemaVersion = 1
	maxJobs       = 32
	timeLayout    = "2006-01-02T15:04:05.000Z07:00"
)

var taskIDPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`)

type Task struct {
	ID             string            `json:"id"`
	Cwd            string            `json:"cwd"`
	Argv           []string          `json:"argv"`
	TimeoutMs      int               `json:"timeoutMs"`
	SerialGroup    string            `json:"serialGroup,omitempty"`
	Env            map[string]string `json:"env,omitempty"`
	WindowsCmdLine string            `json:"windowsCmdLine,omitempty"`
}

type Plan struct {
	SchemaVersion int    `json:"schemaVersion"`
	RunID         string `json:"runId"`
	Jobs          int    `json:"jobs"`
	OutDir        string `json:"outDir"`
	Tasks         []Task `json:"tasks"`
}

type TaskResult struct {
	ID          string   `json:"id"`
	Argv        []string `json:"argv"`
	Cwd         string   `json:"cwd"`
	Status      string   `json:"status"`
	ExitCode    *int     `json:"exitCode"`
	Signal      *string  `json:"signal"`
	DurationMs  int64    `json:"durationMs"`
	StdoutBytes int64    `json:"stdoutBytes"`
	StderrBytes int64    `json:"stderrBytes"`
	StdoutPath  string   `json:"stdoutPath"`
	StderrPath  string   `json:"stderrPath"`
	Error       string   `json:"error,omitempty"`
}

type Summary struct {
	Total     int `json:"total"`
	Passed    int `json:"passed"`
	Failed    int `json:"failed"`
	TimedOut  int `json:"timedOut"`
	Errored   int `json:"errored"`
	Cancelled int `json:"cancelled"`
}

type Report struct {
	SchemaVersion int          `json:"schemaVersion"`
	RunID         string       `json:"runId"`
	Runner        string       `json:"runner"`
	Jobs          int          `json:"jobs"`
	Status        string       `json:"status"`
	StartedAt     string       `json:"startedAt"`
	FinishedAt    string       `json:"finishedAt"`
	DurationMs    int64        `json:"durationMs"`
	OutDir        string       `json:"outDir"`
	PlanPath      string       `json:"planPath"`
	Summary       Summary      `json:"summary"`
	Tasks         []TaskResult `json:"tasks"`
}

type taskDone struct {
	index  int
	group  string
	result TaskResult
}

func nowISO() string {
	return time.Now().UTC().Format(timeLayout)
}

func validatePlan(plan Plan) error {
	if plan.SchemaVersion != schemaVersion {
		return fmt.Errorf("unsupported plan schemaVersion %d", plan.SchemaVersion)
	}
	if plan.Jobs < 1 || plan.Jobs > maxJobs {
		return fmt.Errorf("jobs must be between 1 and %d", maxJobs)
	}
	if len(plan.Tasks) == 0 {
		return errors.New("plan has no tasks")
	}
	seen := map[string]bool{}
	for _, task := range plan.Tasks {
		if !taskIDPattern.MatchString(task.ID) {
			return fmt.Errorf("invalid task id %q", task.ID)
		}
		if seen[task.ID] {
			return fmt.Errorf("duplicate task id %q", task.ID)
		}
		seen[task.ID] = true
		if len(task.Argv) == 0 || strings.TrimSpace(task.Argv[0]) == "" {
			return fmt.Errorf("task %q has empty argv", task.ID)
		}
		if task.TimeoutMs <= 0 {
			return fmt.Errorf("task %q has invalid timeoutMs", task.ID)
		}
		info, err := os.Stat(task.Cwd)
		if err != nil || !info.IsDir() {
			return fmt.Errorf("task %q cwd is not a directory: %s", task.ID, task.Cwd)
		}
	}
	return nil
}

func mergedEnv(overrides map[string]string) []string {
	if len(overrides) == 0 {
		return nil
	}
	values := map[string]string{}
	names := map[string]string{}
	for _, entry := range os.Environ() {
		if key, value, ok := strings.Cut(entry, "="); ok {
			names[envKey(key)] = key
			values[key] = value
		}
	}
	for key, value := range overrides {
		if existing, ok := names[envKey(key)]; ok {
			delete(values, existing)
		}
		names[envKey(key)] = key
		values[key] = value
	}
	out := make([]string, 0, len(values))
	for key, value := range values {
		out = append(out, key+"="+value)
	}
	return out
}

func fileSize(path string) int64 {
	info, err := os.Stat(path)
	if err != nil {
		return 0
	}
	return info.Size()
}

func resultForUnstarted(task Task, outDir string) TaskResult {
	return TaskResult{
		ID:         task.ID,
		Argv:       task.Argv,
		Cwd:        task.Cwd,
		Status:     "cancelled",
		StdoutPath: filepath.Join(outDir, task.ID+".stdout.log"),
		StderrPath: filepath.Join(outDir, task.ID+".stderr.log"),
	}
}

func finishResult(result *TaskResult, waitErr error, parent context.Context) {
	if waitErr == nil {
		code := 0
		result.ExitCode = &code
		result.Status = "pass"
		return
	}
	var exitErr *exec.ExitError
	if errors.As(waitErr, &exitErr) {
		if status, ok := exitErr.Sys().(syscall.WaitStatus); ok && status.Signaled() {
			signalName := status.Signal().String()
			result.Signal = &signalName
		} else {
			code := exitErr.ExitCode()
			result.ExitCode = &code
		}
		result.Status = "fail"
		return
	}
	if parent.Err() != nil {
		result.Status = "cancelled"
		return
	}
	result.Status = "error"
	result.Error = waitErr.Error()
}

func runTask(parent context.Context, task Task, outDir string) TaskResult {
	started := time.Now()
	result := TaskResult{
		ID:         task.ID,
		Argv:       task.Argv,
		Cwd:        task.Cwd,
		StdoutPath: filepath.Join(outDir, task.ID+".stdout.log"),
		StderrPath: filepath.Join(outDir, task.ID+".stderr.log"),
	}
	outFile, err := os.Create(result.StdoutPath)
	if err != nil {
		result.Status = "error"
		result.Error = err.Error()
		return result
	}
	errFile, err := os.Create(result.StderrPath)
	if err != nil {
		_ = outFile.Close()
		result.Status = "error"
		result.Error = err.Error()
		return result
	}
	cmd := exec.Command(task.Argv[0], task.Argv[1:]...)
	cmd.Dir = task.Cwd
	cmd.Env = mergedEnv(task.Env)
	cmd.Stdout = outFile
	cmd.Stderr = errFile
	prepareProcess(cmd, task.WindowsCmdLine)
	if err := cmd.Start(); err != nil {
		_ = outFile.Close()
		_ = errFile.Close()
		result.Status = "error"
		result.Error = err.Error()
		result.DurationMs = time.Since(started).Milliseconds()
		return result
	}
	pid := cmd.Process.Pid
	handle := attachProcessTree(pid)
	waitCh := make(chan error, 1)
	go func() { waitCh <- cmd.Wait() }()
	ctx, cancel := context.WithTimeout(parent, time.Duration(task.TimeoutMs)*time.Millisecond)
	var waitErr error
	select {
	case waitErr = <-waitCh:
	case <-ctx.Done():
		if parent.Err() != nil {
			result.Status = "cancelled"
		} else {
			result.Status = "timeout"
		}
		terminateProcessTree(handle, pid)
		waitErr = <-waitCh
	}
	cancel()
	cleanupProcessTree(handle, pid)
	_ = outFile.Close()
	_ = errFile.Close()
	result.DurationMs = time.Since(started).Milliseconds()
	result.StdoutBytes = fileSize(result.StdoutPath)
	result.StderrBytes = fileSize(result.StderrPath)
	if result.Status == "timeout" || result.Status == "cancelled" {
		return result
	}
	finishResult(&result, waitErr, parent)
	return result
}

func findStartable(remaining []int, tasks []Task, activeGroups map[string]bool) int {
	for pos, index := range remaining {
		group := tasks[index].SerialGroup
		if group == "" || !activeGroups[group] {
			return pos
		}
	}
	return -1
}

func clampJobs(jobs int) int {
	if jobs < 1 {
		return 1
	}
	if jobs > maxJobs {
		return maxJobs
	}
	return jobs
}

func executePlan(parent context.Context, plan Plan, planPath string) Report {
	started := time.Now()
	startedAt := nowISO()
	results := make([]TaskResult, len(plan.Tasks))
	remaining := make([]int, len(plan.Tasks))
	for index := range plan.Tasks {
		remaining[index] = index
	}
	activeGroups := map[string]bool{}
	doneCh := make(chan taskDone, len(plan.Tasks))
	running := 0
	for {
		if parent.Err() == nil {
			for running < clampJobs(plan.Jobs) {
				pos := findStartable(remaining, plan.Tasks, activeGroups)
				if pos < 0 {
					break
				}
				index := remaining[pos]
				remaining = append(remaining[:pos], remaining[pos+1:]...)
				task := plan.Tasks[index]
				if task.SerialGroup != "" {
					activeGroups[task.SerialGroup] = true
				}
				running++
				go func(i int, group string, t Task) {
					doneCh <- taskDone{index: i, group: group, result: runTask(parent, t, plan.OutDir)}
				}(index, task.SerialGroup, task)
			}
		}
		if running == 0 {
			break
		}
		done := <-doneCh
		running--
		if done.group != "" {
			delete(activeGroups, done.group)
		}
		results[done.index] = done.result
	}
	for _, index := range remaining {
		results[index] = resultForUnstarted(plan.Tasks[index], plan.OutDir)
	}
	summary := Summary{Total: len(results)}
	for _, result := range results {
		switch result.Status {
		case "pass":
			summary.Passed++
		case "fail":
			summary.Failed++
		case "timeout":
			summary.TimedOut++
		case "error":
			summary.Errored++
		case "cancelled":
			summary.Cancelled++
		}
	}
	status := "pass"
	if summary.Passed != summary.Total {
		status = "fail"
	}
	return Report{
		SchemaVersion: schemaVersion,
		RunID:         plan.RunID,
		Runner:        "go",
		Jobs:          clampJobs(plan.Jobs),
		Status:        status,
		StartedAt:     startedAt,
		FinishedAt:    nowISO(),
		DurationMs:    time.Since(started).Milliseconds(),
		OutDir:        plan.OutDir,
		PlanPath:      planPath,
		Summary:       summary,
		Tasks:         results,
	}
}

func writeReport(report Report) error {
	data, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	if err := os.WriteFile(filepath.Join(report.OutDir, "summary.json"), data, 0o644); err != nil {
		return err
	}
	_, err = os.Stdout.Write(data)
	return err
}

func run() int {
	planPath := flag.String("plan", "", "path to normalized execution plan JSON")
	flag.Parse()
	if *planPath == "" {
		fmt.Fprintln(os.Stderr, "peaks-exec: --plan is required")
		return 1
	}
	raw, err := os.ReadFile(*planPath)
	if err != nil {
		fmt.Fprintln(os.Stderr, "peaks-exec:", err)
		return 1
	}
	var plan Plan
	if err := json.Unmarshal(raw, &plan); err != nil {
		fmt.Fprintln(os.Stderr, "peaks-exec: invalid plan JSON:", err)
		return 1
	}
	if err := validatePlan(plan); err != nil {
		fmt.Fprintln(os.Stderr, "peaks-exec:", err)
		return 1
	}
	if err := os.MkdirAll(plan.OutDir, 0o755); err != nil {
		fmt.Fprintln(os.Stderr, "peaks-exec:", err)
		return 1
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	report := executePlan(ctx, plan, *planPath)
	if err := writeReport(report); err != nil {
		fmt.Fprintln(os.Stderr, "peaks-exec: write report:", err)
		return 1
	}
	if report.Status == "pass" {
		return 0
	}
	return 1
}

func main() {
	os.Exit(run())
}
