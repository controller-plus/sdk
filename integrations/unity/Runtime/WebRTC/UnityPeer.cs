#if CONTROLLER_PLUS_WEBRTC
using System;
using System.Collections;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;
using Unity.WebRTC;
using UnityEngine;

// Nothing in a game refers to this assembly, it registers itself. Without this line, code stripping leaves it out of the build and every phone falls back to the relay.
[assembly: UnityEngine.Scripting.AlwaysLinkAssembly]

namespace ControllerPlus
{
    // Optional desktop adapter. No media tracks, camera or microphone permissions.
    internal sealed class UnityPeer : IControllerPlusPeer, IControllerPlusPeerRoute
    {
        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.BeforeSceneLoad)]
        private static void Register()
        {
            ControllerPlusInput.PeerFactory=(game,answer,candidate,packet,failed)=>
                new UnityPeer(game,answer,candidate,packet,failed);
        }

        private readonly ControllerPlusInput game;
        private readonly Action<string> answer;
        private readonly Action<string,string,int> candidate;
        private readonly Action failed;
        private readonly List<RTCIceCandidateInit> waiting=new List<RTCIceCandidateInit>();
        private readonly List<RTCIceCandidateInit> sending=new List<RTCIceCandidateInit>();
        private RTCPeerConnection pc;
        private RTCDataChannel input,control;
        private bool disposed,working,remote,answered;
        private Coroutine negotiation;

        private UnityPeer(ControllerPlusInput game,Action<string> answer,Action<string,string,int> candidate,
            Action<byte[],bool> packet,Action failed)
        {
            this.game=game;this.answer=answer;this.candidate=candidate;this.failed=failed;
            var config=new RTCConfiguration { iceServers=game.PeerStunUrls.Length==0 ?
                Array.Empty<RTCIceServer>() : new[]{new RTCIceServer { urls=game.PeerStunUrls }} };
            try {
                pc=new RTCPeerConnection(ref config);
                input=pc.CreateDataChannel("input",new RTCDataChannelInit {negotiated=true,id=0,ordered=false,maxRetransmits=0});
                control=pc.CreateDataChannel("control",new RTCDataChannelInit {negotiated=true,id=1,ordered=true});
                input.OnMessage=bytes=>{if (!disposed) packet(bytes,false);};
                control.OnMessage=bytes=>{if (!disposed) packet(bytes,true);};
                input.OnClose=control.OnClose=()=>{if (!disposed) failed();};
                pc.OnConnectionStateChange=state=>{
                    if (!disposed && (state==RTCPeerConnectionState.Failed || state==RTCPeerConnectionState.Closed)) failed();
                };
                pc.OnIceCandidate=ice=>{
                    if (disposed || ice==null || string.IsNullOrEmpty(ice.Candidate) || ice.Candidate.Length>=512) return;
                    if (answered) candidate(ice.Candidate,ice.SdpMid,ice.SdpMLineIndex??0);
                    else if (sending.Count<64) sending.Add(new RTCIceCandidateInit {
                        candidate=ice.Candidate,sdpMid=ice.SdpMid,sdpMLineIndex=ice.SdpMLineIndex
                    });
                };
            } catch { Dispose(); throw; }
        }

        public bool Open { get { return !disposed && input.ReadyState==RTCDataChannelState.Open &&
            control.ReadyState==RTCDataChannelState.Open && pc.ConnectionState==RTCPeerConnectionState.Connected; } }
        public void Accept(string offer)
        {
            if (disposed || working) return;
            working=true; answered=remote=false;
            negotiation=game.StartCoroutine(Negotiate(offer));
        }
        private IEnumerator Negotiate(string offer)
        {
            var description=new RTCSessionDescription {type=RTCSdpType.Offer,sdp=offer};
            RTCSetSessionDescriptionAsyncOperation set;
            try { set=pc.SetRemoteDescription(ref description); } catch (Exception) { failed();yield break; }
            yield return set;
            if (disposed || set.IsError) { failed();yield break; }
            remote=true;
            foreach (var c in waiting) Add(c);
            waiting.Clear();
            RTCSessionDescriptionAsyncOperation response;
            try { response=pc.CreateAnswer(); } catch (Exception) { failed();yield break; }
            yield return response;
            if (disposed || response.IsError) { failed();yield break; }
            var result=response.Desc;
            try { set=pc.SetLocalDescription(ref result); } catch (Exception) { failed();yield break; }
            yield return set;
            if (disposed || set.IsError) { failed();yield break; }
            answer(result.sdp);
            answered=true;
            foreach(var c in sending)candidate(c.candidate,c.sdpMid,c.sdpMLineIndex??0);
            sending.Clear();working=false;negotiation=null;
        }
        public void Candidate(string value,string mid,int index)
        {
            if(disposed)return;
            var c=new RTCIceCandidateInit {candidate=value,sdpMid=mid,sdpMLineIndex=index};
            if (remote) Add(c);
            else if (waiting.Count<64) waiting.Add(c);
        }
        private void Add(RTCIceCandidateInit value)
        {
            try { using(var c=new RTCIceCandidate(value)) pc.AddIceCandidate(c); }
            catch (Exception) { /* Other ICE candidates can still establish the connection. */ }
        }
        // WebRTC times its own checks of the route. No message of ours, no picture of the game is in it.
        public void Route(Action<int?> found)
        {
            if (disposed || !game.isActiveAndEnabled) { found(null); return; }
            game.StartCoroutine(Ask(found));
        }
        private IEnumerator Ask(Action<int?> found)
        {
            RTCStatsReportAsyncOperation asked;
            try { asked=pc.GetStats(); } catch (Exception) { asked=null; }
            if (asked==null) { found(null);yield break; }
            yield return asked;
            int? ms=null;
            if (!disposed && !asked.IsError) using (var report=asked.Value) {
                string chosen=null; RTCStats pair;
                foreach (var one in report.Stats.Values)
                    if (one is RTCTransportStats transport && !string.IsNullOrEmpty(transport.selectedCandidatePairId)) chosen=transport.selectedCandidatePairId;
                if (chosen!=null && report.Stats.TryGetValue(chosen,out pair) && pair is RTCIceCandidatePairStats route && route.responsesReceived>0)
                    ms= // 0 is an answer too: less than a millisecond, in the same room
                        (int)Math.Round(route.currentRoundTripTime*1000);
            }
            found(ms);
        }
        public bool SendControl(string json)
        {
            try {
                if(!Open || control.BufferedAmount>16384)return false;
                control.Send(json);return true;
            } catch (Exception) { return false; }
        }
        public bool SendInput(byte[] bytes)
        {
            try {
                if(!Open || input.BufferedAmount>4096)return false;
                input.Send(bytes);return true;
            } catch (Exception) { return false; }
        }
        public void Dispose()
        {
            if(disposed)return;
            disposed=true;
            if(negotiation!=null && game!=null)game.StopCoroutine(negotiation);
            waiting.Clear();sending.Clear();
            var sockets=FirewallWait.Hold();
            try { input?.Dispose();control?.Dispose();pc?.Dispose(); } finally { FirewallWait.Release(sockets); }
        }
    }

    // While the macOS firewall has not decided about a program (an unsigned build, or its question is still on the screen), macOS takes a second
    // to close each UDP socket. WebRTC closes them while the game and every other direct link wait for it, so the whole game would stand still
    // whenever a phone leaves. With a second handle on the sockets that is instant, and a thread of its own closes the last handle.
    internal static class FirewallWait
    {
#if UNITY_EDITOR_OSX || UNITY_STANDALONE_OSX
        private const int SocketLevel=0xffff,SocketType=0x1008,Datagram=2,Last=1024; // sys/socket.h; WebRTC waits with select(), which takes no handle above 1023
        [DllImport("libc")] private static extern int getsockopt(int handle,int level,int name,out int value,ref uint size);
        [DllImport("libc")] private static extern int dup(int handle);
        [DllImport("libc")] private static extern int close(int handle);

        public static List<int> Hold()
        {
            var found=new List<int>();var held=new List<int>();
            try
            {
                for(int handle=3;handle<Last;handle++){int type;uint size=4;if(getsockopt(handle,SocketLevel,SocketType,out type,ref size)==0 && type==Datagram)found.Add(handle);}
                foreach(int handle in found){int copy=dup(handle);if(copy>=0)held.Add(copy);}
            }
            catch(System.TypeLoadException) { } // no such library or function: the link closes the slow way
            return held;
        }
        public static void Release(List<int> held)
        {
            if(held.Count>0)new Thread(()=>{foreach(int copy in held)close(copy);}){IsBackground=true,Name="Controller+ sockets"}.Start();
        }
#else
        public static List<int> Hold() { return null; }
        public static void Release(List<int> held) { }
#endif
    }
}
#endif
