//go:build !windows

package main

import (
	"os/exec"
	"syscall"
	"time"
)

const killGrace = 300 * time.Millisecond

type processHandle struct{}

func envKey(key string) string {
	return key
}

func prepareProcess(cmd *exec.Cmd, rawCmdLine string) {
	_ = rawCmdLine
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
}

func attachProcessTree(pid int) *processHandle {
	return nil
}

func terminateProcessTree(handle *processHandle, pid int) {
	_ = handle
	_ = syscall.Kill(-pid, syscall.SIGTERM)
	time.Sleep(killGrace)
	_ = syscall.Kill(-pid, syscall.SIGKILL)
}

func cleanupProcessTree(handle *processHandle, pid int) {
	_ = handle
	_ = syscall.Kill(-pid, syscall.SIGKILL)
}
