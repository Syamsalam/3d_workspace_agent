using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;

internal static class QaHost {
    [StructLayout(LayoutKind.Sequential)] struct Capabilities { public IntPtr Sid, Groups; public uint Count, Reserved; }
    [StructLayout(LayoutKind.Sequential)] struct SidGroup { public IntPtr Sid; public uint Attributes; }
    [StructLayout(LayoutKind.Sequential)] struct Startup {
        public int Size; public IntPtr Reserved, Desktop, Title;
        public uint X, Y, Width, Height, Cols, Rows, Fill, Flags;
        public ushort Show, ReservedSize; public IntPtr ReservedData, Input, Output, Error;
    }
    [StructLayout(LayoutKind.Sequential)] struct StartupEx { public Startup Info; public IntPtr Attributes; }
    [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr Process, Thread; public uint ProcessId, ThreadId; }
    [StructLayout(LayoutKind.Sequential)] struct BasicLimits {
        public long ProcessTime, JobTime; public uint Flags; public UIntPtr MinWorking, MaxWorking;
        public uint Processes; public UIntPtr Affinity; public uint Priority, Schedule;
    }
    [StructLayout(LayoutKind.Sequential)] struct Limits {
        public BasicLimits Basic; public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }
    [DllImport("userenv.dll", CharSet=CharSet.Unicode)] static extern int CreateAppContainerProfile(string name,string display,string description,IntPtr capabilities,uint count,out IntPtr sid);
    [DllImport("userenv.dll", CharSet=CharSet.Unicode)] static extern int DeleteAppContainerProfile(string name);
    [DllImport("userenv.dll", CharSet=CharSet.Unicode)] static extern int DeriveAppContainerSidFromAppContainerName(string name,out IntPtr sid);
    [DllImport("advapi32.dll")] static extern IntPtr FreeSid(IntPtr sid);
    [DllImport("advapi32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool ConvertStringSidToSid(string value,out IntPtr sid);
    [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr pointer);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,int flags,ref IntPtr size);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr list,uint flags,IntPtr key,IntPtr value,IntPtr size,IntPtr oldValue,IntPtr returned);
    [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool CreateProcessW(string exe,StringBuilder args,IntPtr processAttrs,IntPtr threadAttrs,bool inherit,uint flags,IntPtr environment,string cwd,ref StartupEx startup,out ProcessInfo info);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool DuplicateHandle(IntPtr source,IntPtr handle,IntPtr target,out IntPtr duplicate,uint access,bool inherit,uint flags);
    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr GetStdHandle(int id);
    [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attributes,IntPtr name);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job,int type,ref Limits info,uint size);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
    [DllImport("kernel32.dll",SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll",SetLastError=true)] static extern uint WaitForSingleObject(IntPtr handle,uint milliseconds);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr process,out uint result);
    [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr process,uint code);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("advapi32.dll",SetLastError=true)] static extern bool OpenProcessToken(IntPtr process,uint access,out IntPtr token);
    [DllImport("advapi32.dll",SetLastError=true)] static extern bool GetTokenInformation(IntPtr token,int infoClass,IntPtr buffer,uint size,out uint needed);

    static void Check(bool success,string operation) {
        if (!success) throw new Win32Exception(Marshal.GetLastWin32Error(),operation+": "+new Win32Exception(Marshal.GetLastWin32Error()).Message);
    }
    static void HResult(int result,string operation) {
        if(result<0) throw new InvalidOperationException(operation+": "+Marshal.GetExceptionForHR(result).Message);
    }
    static string Quote(string value) {
        var result=new StringBuilder("\""); int slashes=0;
        foreach(char character in value) {
            if(character=='\\') { slashes++; continue; }
            if(character=='\"') result.Append('\\',slashes*2+1); else result.Append('\\',slashes);
            result.Append(character); slashes=0;
        }
        return result.Append('\\',slashes*2).Append('"').ToString();
    }
    static IntPtr Pack<T>(T value,List<IntPtr> allocations) where T:struct {
        var pointer=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(T))); allocations.Add(pointer); Marshal.StructureToPtr(value,pointer,false); return pointer;
    }
    static void Init(string name,string root) {
        if(!Directory.Exists(root) || Directory.EnumerateFileSystemEntries(root).Any()) throw new ArgumentException("QA directory must be new and empty.");
        IntPtr sid; HResult(CreateAppContainerProfile(name,name,"Lantai Studio temporary QA",IntPtr.Zero,0,out sid),"CreateAppContainerProfile");
        try {
            var acl=Directory.GetAccessControl(root);
            acl.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(sid),FileSystemRights.Modify|FileSystemRights.Synchronize,InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,PropagationFlags.None,AccessControlType.Allow));
            Directory.SetAccessControl(root,acl);
            var config=new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,"icacls.exe"),Quote(root)+" /setintegritylevel (OI)(CI)L /Q");
            config.UseShellExecute=false; config.CreateNoWindow=true;
            using(var tool=Process.Start(config)) { tool.WaitForExit(); if(tool.ExitCode!=0) throw new Exception("Cannot label private QA directory."); }
        } catch { DeleteAppContainerProfile(name); throw; } finally { FreeSid(sid); }
    }
    static void VerifyToken(IntPtr process,IntPtr sid) {
        IntPtr token;Check(OpenProcessToken(process,8,out token),"OpenProcessToken");var buffer=Marshal.AllocHGlobal(256);uint needed;
        try {
            Check(GetTokenInformation(token,29,buffer,256,out needed),"TokenIsAppContainer");
            if(Marshal.ReadInt32(buffer)!=1) throw new Exception("Process is not isolated.");
            Check(GetTokenInformation(token,31,buffer,256,out needed),"TokenAppContainerSid");
            if(!new SecurityIdentifier(sid).Equals(new SecurityIdentifier(Marshal.ReadIntPtr(buffer)))) throw new Exception("Incorrect AppContainer identity.");
        } finally { Marshal.FreeHGlobal(buffer);CloseHandle(token); }
    }
    static int Run(string name,string root,string node,string access,uint timeout,string[] args) {
        if(access!="offline" && access!="registry") throw new ArgumentException("Unknown isolation mode.");
        if(timeout<100 || timeout>180000) throw new ArgumentException("Invalid timeout.");
        var cwd=Path.Combine(root,"project");var scratch=Path.Combine(root,"temp");var system=Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        var env=new SortedDictionary<string,string>(StringComparer.OrdinalIgnoreCase) {
            {"SystemRoot",system},{"WINDIR",system},{"ComSpec",Path.Combine(Environment.SystemDirectory,"cmd.exe")},
            {"PATH",Path.GetDirectoryName(node)+";"+Environment.SystemDirectory},{"PATHEXT",".COM;.EXE;.BAT;.CMD"},
            {"TEMP",scratch},{"TMP",scratch},{"HOME",scratch},{"USERPROFILE",scratch},{"LOCALAPPDATA",scratch},{"APPDATA",scratch},
            {"CI","1"},{"NO_COLOR","1"},{"npm_config_cache",Path.Combine(scratch,"npm-cache")},{"npm_config_registry","https://registry.npmjs.org/"},
            {"npm_config_userconfig",Path.Combine(scratch,"user.npmrc")},{"npm_config_globalconfig",Path.Combine(scratch,"global.npmrc")},
            {"npm_config_offline",access=="registry"?"false":"true"},{"npm_config_update_notifier","false"},
            {"NODE_OPTIONS","--max-old-space-size=160 --preserve-symlinks --preserve-symlinks-main --test-isolation=none"+
                (access=="offline" ? " --require=\""+Path.Combine(Path.GetDirectoryName(node),"qa-sync-stdio.cjs").Replace('\\','/')+"\"" : "")}
        };
        IntPtr sid;HResult(DeriveAppContainerSidFromAppContainerName(name,out sid),"DeriveAppContainerSid");
        var allocations=new List<IntPtr>();var handles=new List<IntPtr>();var startup=new StartupEx();var child=new ProcessInfo();
        IntPtr job=IntPtr.Zero, internet=IntPtr.Zero;bool attributesReady=false,childStarted=false;
        try {
            var capabilities=new Capabilities();capabilities.Sid=sid;
            if(access=="registry") { Check(ConvertStringSidToSid("S-1-15-3-1",out internet),"internetClient capability");capabilities.Groups=Pack(new SidGroup{Sid=internet,Attributes=4},allocations);capabilities.Count=1; }
            IntPtr size=IntPtr.Zero;InitializeProcThreadAttributeList(IntPtr.Zero,2,0,ref size);
            startup.Attributes=Marshal.AllocHGlobal(size);allocations.Add(startup.Attributes);
            Check(InitializeProcThreadAttributeList(startup.Attributes,2,0,ref size),"InitializeProcThreadAttributeList");attributesReady=true;
            Check(UpdateProcThreadAttribute(startup.Attributes,0,new IntPtr(0x20009),Pack(capabilities,allocations),new IntPtr(Marshal.SizeOf(typeof(Capabilities))),IntPtr.Zero,IntPtr.Zero),"AppContainer capabilities");
            var inherited=Marshal.AllocHGlobal(IntPtr.Size*3);allocations.Add(inherited);
            foreach(int id in new[]{-10,-11,-12}) { IntPtr duplicate;Check(DuplicateHandle(GetCurrentProcess(),GetStdHandle(id),GetCurrentProcess(),out duplicate,0,true,2),"Duplicate standard handle");Marshal.WriteIntPtr(inherited,handles.Count*IntPtr.Size,duplicate);handles.Add(duplicate); }
            Check(UpdateProcThreadAttribute(startup.Attributes,0,new IntPtr(0x20002),inherited,new IntPtr(IntPtr.Size*3),IntPtr.Zero,IntPtr.Zero),"Standard handle allowlist");
            startup.Info.Size=Marshal.SizeOf(typeof(StartupEx));startup.Info.Flags=0x100;startup.Info.Input=handles[0];startup.Info.Output=handles[1];startup.Info.Error=handles[2];
            job=CreateJobObject(IntPtr.Zero,IntPtr.Zero);Check(job!=IntPtr.Zero,"CreateJobObject");
            var limit=new Limits();limit.Basic.Flags=0x2000|0x200|0x8;limit.Basic.Processes=16;limit.JobMemory=new UIntPtr(384u*1024u*1024u);
            Check(SetInformationJobObject(job,9,ref limit,(uint)Marshal.SizeOf(typeof(Limits))),"QA resource limits");
            var environment=Marshal.StringToHGlobalUni(String.Join("\0",env.Select(item=>item.Key+"="+item.Value))+"\0\0");allocations.Add(environment);
            var command=new StringBuilder(String.Join(" ",new[]{node}.Concat(args).Select(Quote)));
            Check(CreateProcessW(node,command,IntPtr.Zero,IntPtr.Zero,true,0x08000000|0x80000|0x4000|0x400|4,environment,cwd,ref startup,out child),"Start isolated Node.js");childStarted=true;
            Check(AssignProcessToJobObject(job,child.Process),"Assign QA job");VerifyToken(child.Process,sid);
            Check(ResumeThread(child.Thread)!=0xffffffff,"Resume QA process");
            uint wait=WaitForSingleObject(child.Process,timeout);if(wait==258)throw new TimeoutException("QA exceeded its time limit.");Check(wait==0,"Wait for QA process");
            uint result;Check(GetExitCodeProcess(child.Process,out result),"Read exit status");return unchecked((int)result);
        } finally {
            if(childStarted) { TerminateProcess(child.Process,1);CloseHandle(child.Thread);CloseHandle(child.Process); }
            if(job!=IntPtr.Zero)CloseHandle(job);foreach(var handle in handles)CloseHandle(handle);
            if(attributesReady)DeleteProcThreadAttributeList(startup.Attributes);foreach(var memory in allocations)Marshal.FreeHGlobal(memory);
            if(internet!=IntPtr.Zero)LocalFree(internet);FreeSid(sid);
        }
    }
    static int Main(string[] args) {
        try {
            if(args.Length<2 || !Regex.IsMatch(args[1],@"^LantaiQA\.[a-f0-9]{32}$")) throw new ArgumentException("Invalid QA profile.");
            if(args[0]=="release" && args.Length==2){HResult(DeleteAppContainerProfile(args[1]),"DeleteAppContainerProfile");return 0;}
            if(args[0]=="init" && args.Length==3){Init(args[1],Path.GetFullPath(args[2]));return 0;}
            if(args[0]=="run" && args.Length>=7)return Run(args[1],Path.GetFullPath(args[2]),Path.GetFullPath(args[3]),args[4],UInt32.Parse(args[5],CultureInfo.InvariantCulture),args.Skip(6).ToArray());
            throw new ArgumentException("Invalid QA command.");
        } catch(Exception error){Console.Error.WriteLine("QA_INFRA: "+error.Message);return 125;}
    }
}