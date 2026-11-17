using System;
using System.Threading;

namespace SeaPowerAi.Adapter.Core;

/// <summary>One detached latest capture, including invalidation/fault markers. No unbounded backlog.</summary>
public sealed class LatestPlayerCapture : IDisposable
{
    private readonly object gate=new object();
    private readonly AutoResetEvent changed=new AutoResetEvent(false);
    private PlayerCapture? pending;
    private bool closed, completing;
    public void Publish(PlayerCapture capture)
    {
        if (capture==null) throw new ArgumentNullException(nameof(capture));
        lock (gate) {if (closed || completing) return;pending=capture;changed.Set();}
    }
    public PlayerCapture? Take()
    {
        while (true)
        {
            lock (gate)
            {
                if (closed) return null;
                if (pending!=null) {var value=pending;pending=null;return value;}
                if (completing) return null;
            }
            changed.WaitOne();
        }
    }
    // Close wakes a waiting worker and drops any now-obsolete pending scene snapshot.
    public void Close() {lock (gate) {if (closed) return;closed=true;pending=null;changed.Set();}}
    public void CloseAfterPending() {lock (gate) {if (closed || completing) return;completing=true;changed.Set();}}
    // The owner must close and join the consumer before disposing its wait handle.
    public void Dispose() {Close();changed.Dispose();}
}
