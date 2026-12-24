//go:build windows

package main

import (
	"os/exec"
	"strconv"
	"strings"
	"syscall"
	"unsafe"
)

const (
	jobObjectInfoExtendedLimit   = 9
	jobObjectLimitKillOnJobClose = 0x2000
	processJobAccess             = 0x0101 // PROCESS_SET_QUOTA | PROCESS_TERMINATE
)

var (
	kernel32                     = syscall.NewLazyDLL("kernel32.dll")
	procCreateJobObjectW         = kernel32.NewProc("CreateJobObjectW")
	procSetInformationJobObject  = kernel32.NewProc("SetInformationJobObject")
	procAssignProcessToJobObject = kernel32.NewProc("AssignProcessToJobObject")
	procTerminateJobObject       = kernel32.NewProc("TerminateJobObject")
)

type jobObjectBasicLimitInformation struct {
	PerProcessUserTimeLimit int64
	PerJobUserTimeLimit     int64
	LimitFlags              uint32
	MinimumWorkingSetSize   uintptr
	MaximumWorkingSetSize   uintptr
	ActiveProcessLimit      uint32
	Affinity                uintptr
	PriorityClass           uint32
	SchedulingClass         uint32
}

type jobObjectIoCounters struct {
	ReadOperationCount  uint64
	WriteOperationCount uint64
	OtherOperationCount uint64
	ReadTransferCount   uint64
	WriteTransferCount  uint64
	OtherTransferCount  uint64
}

type jobObjectExtendedLimitInfo struct {
	BasicLimitInformation jobObjectBasicLimitInformation
	IoInfo                jobObjectIoCounters
	ProcessMemoryLimit    uintptr
	JobMemoryLimit        uintptr
	PeakProcessMemoryUsed uintptr
	PeakJobMemoryUsed     uintptr
}

type processHandle struct {
	job uintptr
}

func envKey(key string) string {
	return strings.ToLower(key)
}

func prepareProcess(cmd *exec.Cmd, rawCmdLine string) {
	attr := &syscall.SysProcAttr{
		HideWindow:    true,
		CreationFlags: syscall.CREATE_NEW_PROCESS_GROUP,
	}
	if rawCmdLine != "" {
		attr.CmdLine = rawCmdLine
	}
	cmd.SysProcAttr = attr
}

func createKillOnCloseJob() uintptr {
	job, _, _ := procCreateJobObjectW.Call(0, 0)
	if job == 0 {
		return 0
	}
	info := jobObjectExtendedLimitInfo{}
	info.BasicLimitInformation.LimitFlags = jobObjectLimitKillOnJobClose
	ok, _, _ := procSetInformationJobObject.Call(
		job,
		jobObjectInfoExtendedLimit,
		uintptr(unsafe.Pointer(&info)),
		unsafe.Sizeof(info),
	)
	if ok == 0 {
		_ = syscall.CloseHandle(syscall.Handle(job))
		return 0
	}
	return job
}

func attachProcessTree(pid int) *processHandle {
	job := createKillOnCloseJob()
	if job == 0 {
		return &processHandle{}
	}
	procHandle, err := syscall.OpenProcess(processJobAccess, false, uint32(pid))
	if err != nil {
		_ = syscall.CloseHandle(syscall.Handle(job))
		return &processHandle{}
	}
	defer syscall.CloseHandle(procHandle)
	ok, _, _ := procAssignProcessToJobObject.Call(job, uintptr(procHandle))
	if ok == 0 {
		_ = syscall.CloseHandle(syscall.Handle(job))
		return &processHandle{}
	}
	return &processHandle{job: job}
}

func taskkill(pid int) {
	cmd := exec.Command("taskkill", "/PID", strconv.Itoa(pid), "/T", "/F")
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	_ = cmd.Run()
}

func terminateProcessTree(handle *processHandle, pid int) {
	if handle != nil && handle.job != 0 {
		_, _, _ = procTerminateJobObject.Call(handle.job, 1)
		return
	}
	taskkill(pid)
}

func cleanupProcessTree(handle *processHandle, pid int) {
	if handle != nil && handle.job != 0 {
		_ = syscall.CloseHandle(syscall.Handle(handle.job))
		handle.job = 0
		return
	}
	taskkill(pid)
}
