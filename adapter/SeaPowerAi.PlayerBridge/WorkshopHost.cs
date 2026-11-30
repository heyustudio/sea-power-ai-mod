using System;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace SeaPowerAi.PlayerBridge;

// Only the packaged plugin starts a process. Commands and non-secret settings
// travel on its private pipes. The browser never supplies an executable or URL.
internal sealed class WorkshopHost : IDisposable
{
    private readonly string package,game,data,discovery;
    private readonly BlockingCollection<string> requests=new BlockingCollection<string>(64);
    private int running,closed;
    internal volatile JObject? State;
    internal volatile string? Error;
    internal WorkshopHost(string package,string game,string data,string discovery)
    {this.package=package;this.game=game;this.data=data;this.discovery=discovery;}

    internal void Send(object message)
    {
        if(Volatile.Read(ref closed)!=0)return;
        if(Interlocked.CompareExchange(ref running,1,0)==0){
            Error=null;new Thread(Run){Name="Commander Workshop host",IsBackground=true}.Start();
        }
        if(!requests.TryAdd(JsonConvert.SerializeObject(message)))Error="Companion is busy; try again.";
    }
    private void Run()
    {
        try{
            var start=new ProcessStartInfo(Path.Combine(package,"runtime","node.exe"),"companion/host/server.js --workshop"){
                WorkingDirectory=Path.Combine(package,"app"),UseShellExecute=false,CreateNoWindow=true,
                RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8};
            start.EnvironmentVariables.Remove("NODE_OPTIONS");
            start.EnvironmentVariables.Remove("NODE_PATH");
            start.EnvironmentVariables["SEA_POWER_GAME_DIR"]=game;
            start.EnvironmentVariables["COMPANION_DATA_DIR"]=data;
            start.EnvironmentVariables["COMPANION_CONFIG_DIR"]=Path.Combine(data,"config");
            start.EnvironmentVariables["COMPANION_DISCOVERY_ROOT"]=discovery;
            using var child=new Process{StartInfo=start};
            child.OutputDataReceived+=(_,e)=>{
                if(e.Data==null||!e.Data.StartsWith("{",StringComparison.Ordinal))return;
                try{var state=JObject.Parse(e.Data);if((int?)state["port"] is >0 and <=65535){State=state;Error=(string?)state["error"];}}
                catch(JsonException){Error="Invalid companion settings reply.";}
            };
            child.ErrorDataReceived+=(_,e)=>{if(e.Data?.Contains("already in use")==true)Error="Companion port is in use. Close the other host and retry.";};
            child.Start();child.BeginOutputReadLine();child.BeginErrorReadLine();
            while(!requests.IsCompleted&&!child.HasExited){
                if(requests.TryTake(out string message,250))child.StandardInput.WriteLine(message);
            }
            if(!child.HasExited)child.StandardInput.Close(); // EOF: flush recordings and exit.
            child.WaitForExit();
            if(Volatile.Read(ref closed)==0)Error??="Companion stopped. Open Commander to restart it.";
        }catch(Exception e) when(!(e is OutOfMemoryException)){Error??="Could not start the packaged companion: "+e.GetType().Name;}
        finally{State=null;while(requests.TryTake(out _)){}Interlocked.Exchange(ref running,0);}
    }
    internal void OpenBrowser(string section)
    {
        if(State?["port"]?.Value<int>() is not int port)return;
        if(section!="providers"&&section!="profiles"&&section!="replays"&&section!="commanders")return;
        var uri=$"http://127.0.0.1:{port}/#{section}";
        new Thread(()=>{try{Process.Start(new ProcessStartInfo(uri){UseShellExecute=true})?.Dispose();}
            catch(Exception e) when(!(e is OutOfMemoryException)){Error="Open "+uri+" in your browser.";}}){IsBackground=true}.Start();
    }
    public void Dispose(){if(Interlocked.Exchange(ref closed,1)==0)requests.CompleteAdding();}
}
