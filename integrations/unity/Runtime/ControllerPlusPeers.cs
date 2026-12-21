using System;
using System.Collections.Generic;
using System.Text;
using UnityEngine;

namespace ControllerPlus
{
    /// The optional transport is installed by the Unity WebRTC assembly. Room membership,
    /// game commands and signaling always use the authenticated host connection.
    public interface IControllerPlusPeer : IDisposable
    {
        bool Open { get; }
        void Accept(string offer);
        void Candidate(string value, string mid, int index);
        bool SendControl(string json);
        bool SendInput(byte[] bytes);
    }

    public sealed partial class ControllerPlusInput
    {
        public delegate IControllerPlusPeer CreatePeer(ControllerPlusInput game,
            Action<string> answer, Action<string,string,int> candidate,
            Action<byte[],bool> packet, Action failed);
        public static CreatePeer PeerFactory { get; set; }
        [Serializable] private sealed class WelcomeIce { public PeerIce peer; }
        [Serializable] private sealed class PeerIce { public IceUrls[] ice; }
        [Serializable] private sealed class IceUrls { public string[] urls; }
        // Use only the public discovery addresses advertised by the service.
        // A local relay can omit ICE servers entirely. No purchase data is involved.
        public string[] PeerStunUrls { get; private set; } = Array.Empty<string>();
        private void ReadPeerIce(string raw)
        {
            PeerStunUrls=Array.Empty<string>();
            if (!CanOfferPeers) return;
            try {
                var servers=JsonUtility.FromJson<WelcomeIce>(raw)?.peer?.ice;
                if (servers==null) return;
                var urls=new List<string>();
                foreach(var server in servers) foreach(var url in server?.urls??Array.Empty<string>())
                    if ((url=="stun:stun.cloudflare.com:3478" || url=="stun:stun.cloudflare.com:53") && !urls.Contains(url)) urls.Add(url);
                PeerStunUrls=urls.ToArray();
            } catch (ArgumentException) { }
        }
        /// Set before connecting a relay lobby. Unsupported builds continue over the socket.
        public bool EnablePeerInput { get; set; }
        public bool CanOfferPeers { get { return EnablePeerInput && PeerFactory != null; } }
        public bool HasPeerInput(string id)
        {
            PeerTrack track;
            return id!=null && tracks.TryGetValue(id,out track) && track.usingPeer &&
                track.live!=null && track.live.pipe.Open && OutputNow-track.live.lastHeard<2;
        }
        public int? PeerPingMs(string id)
        {
            return HasPeerInput(id) ? tracks[id].live.ping : null;
        }

        [Serializable] private sealed class Description { public string type,sdp; }
        [Serializable] private sealed class Ice { public string candidate,sdpMid; public int sdpMLineIndex; }
        [Serializable] private sealed class SignalData { public Description description; public Ice candidate; public string[] extensions; public bool bye; }
        [Serializable] private sealed class SignalFrame { public string playerId,link; public SignalData data; }
        [Serializable] private sealed class Marker { public string type,link; }
        [Serializable] private sealed class DrainFrame { public string playerId; public Marker payload; }
        private sealed class PeerTrack
        {
            internal int sequence=-1;
            internal bool usingPeer;
            internal PeerPath live,pending;
            internal double lastOffer=-10;
        }
        private sealed class PeerPath
        {
            internal string player,id;
            internal int epoch;
            internal IControllerPlusPeer pipe;
            internal bool handoff,probed,drained,ended;
            internal double deadline,lastHeard;
            internal int? ping;
            internal int candidates;
        }
        private readonly Dictionary<string,PeerTrack> tracks=new Dictionary<string,PeerTrack>();
        private readonly List<PeerPath> retire=new List<PeerPath>();
        private PeerTrack Track(string id)
        {
            PeerTrack tr;
            if (!tracks.TryGetValue(id,out tr)) tracks[id]=tr=new PeerTrack();
            return tr;
        }
        private bool Owns(PeerPath link)
        {
            PeerTrack tr;
            return !link.ended && ready && !closed && generation==link.epoch &&
                tracks.TryGetValue(link.player,out tr) && (tr.pending==link || tr.live==link) && phones.ContainsKey(link.player);
        }
        private void SendSignal(PeerPath link,string data)
        {
            if (!Owns(link)) return;
            string body="{\"playerId\":"+Quote(link.player)+",\"link\":"+Quote(link.id)+",\"data\":"+data+"}";
            if (!Enqueue("{\"v\":1,\"type\":\"command\",\"command\":\"signal\",\"payload\":"+body+"}")) link.ended=true;
        }
        private static bool ValidLink(string id)
        {
            if (id==null || id.Length<4 || id.Length>16) return false;
            foreach(char c in id) if(!(c>='0'&&c<='9'||c>='a'&&c<='z'))return false;
            return true;
        }
        private void AcceptPeerSignal(string json)
        {
            if (json.Length>20000) return;
            SignalFrame msg;
            try { msg=JsonUtility.FromJson<SignalFrame>(json); } catch (ArgumentException) { return; }
            if (msg==null || msg.data==null || !ValidLink(msg.link) || string.IsNullOrEmpty(msg.playerId) ||
                !phones.ContainsKey(msg.playerId)) return;
            var tr=Track(msg.playerId);
            PeerPath current=tr.pending?.id==msg.link ? tr.pending : tr.live?.id==msg.link ? tr.live : null;
            if (msg.data.bye) { if (current!=null) current.ended=true; return; }
            var offer=msg.data.description;
            if (offer==null || string.IsNullOrEmpty(offer.sdp)) {
                var ice=msg.data.candidate;
                if (current==null || !Owns(current) || ice==null || string.IsNullOrEmpty(ice.candidate) ||
                    ice.candidate.Length>=512 || (ice.sdpMid??"").Length>64 || ice.sdpMLineIndex!=0 ||
                    ++current.candidates>64) return;
                current.pipe.Candidate(ice.candidate,ice.sdpMid??"0",0);
                return;
            }
            // Only a data-channel offer for this room can allocate a transport.
            string sdp=offer.sdp;
            if (offer.type!="offer" || sdp.Length>16384 || !sdp.StartsWith("v=0",StringComparison.Ordinal) ||
                !sdp.Contains("m=application ") || sdp.Contains("m=audio ") || sdp.Contains("m=video ") ||
                sdp.Contains("\0") || OutputNow-tr.lastOffer<.3) return;
            tr.lastOffer=OutputNow;
            if (current!=null) {
                if (!Owns(current)) return;
                current.candidates=0;
                current.pipe.Accept(sdp);
                return;
            }
            ClosePath(tr.pending);
            var link=new PeerPath { player=msg.playerId,id=msg.link,epoch=generation,deadline=OutputNow+12,
                handoff=Array.IndexOf(msg.data.extensions??Array.Empty<string>(),"path-handoff")>=0 };
            tr.pending=link;
            try {
                link.pipe=PeerFactory(this,
                    answer=>SendSignal(link,"{\"description\":{\"type\":\"answer\",\"sdp\":"+Quote(answer)+"},\"extensions\":[\"path-handoff\"]}"),
                    (candidate,mid,index)=>SendSignal(link,"{\"candidate\":{\"candidate\":"+Quote(candidate)+",\"sdpMid\":"+Quote(mid??"0")+",\"sdpMLineIndex\":"+index+"}}"),
                    (bytes,control)=>PeerPacket(link,bytes,control),()=>link.ended=true);
                link.pipe.Accept(sdp);
            } catch (Exception) { link.ended=true; }
        }
        private void Promote(PeerPath link,PeerTrack track)
        {
            if (!Owns(link) || track.pending!=link || !link.pipe.Open) return;
            ClosePath(track.live);
            track.pending=null; track.live=link; link.lastHeard=OutputNow;
        }
        private void PeerDrain(string raw)
        {
            DrainFrame f;
            try { f=JsonUtility.FromJson<DrainFrame>(raw); } catch (ArgumentException) { return; }
            if (f!=null && !string.IsNullOrEmpty(f.playerId) && tracks.TryGetValue(f.playerId,out var tr))
                Drained(tr.pending,f.payload?.link);
        }
        private void Drained(PeerPath link,string id)
        {
            if (link!=null && Owns(link) && link.probed && id==link.id && link.pipe.Open)
                link.drained=link.pipe.SendControl("{\"type\":\"path-drained\"}");
        }
        private void PeerPacket(PeerPath link,byte[] bytes,bool control)
        {
            if (!Owns(link) || bytes==null || bytes.Length==0 || bytes.Length>1024) return;
            var tr=tracks[link.player];
            if (bytes[0]==123 && control) {
                Marker m;
                try { m=JsonUtility.FromJson<Marker>(Encoding.UTF8.GetString(bytes)); } catch (ArgumentException) { return; }
                if (m==null) return;
                if (m.type=="path-probe" && tr.pending==link) {
                    link.handoff=true;
                    link.probed=link.pipe.SendControl("{\"type\":\"path-ready\"}");
                } else if (m.type=="path-drain" && tr.live==link) Drained(tr.pending,m.link);
                else if (m.type=="path-active" && link.drained) Promote(link,tr);
                return;
            }
            if (bytes[0]==2 && bytes.Length==5) {
                link.pipe.SendInput(new byte[]{3,bytes[1],bytes[2]});
                int rtt=bytes[3]|bytes[4]<<8;
                link.lastHeard=OutputNow; link.ping=rtt==65535 ? (int?)null : rtt;
                return;
            }
            if (paused || !link.pipe.Open || !TryPeerInput(bytes,link.player,out Frame input)) return;
            if (tr.pending==link && !link.handoff) Promote(link,tr);
            if (tr.live!=link) return;
            link.lastHeard=OutputNow;
            Apply(input,true);
        }
        // The session has one 16-bit input sequence across peer and socket. Repeats
        // refresh liveness, but must not fire a second press or rewind the stick.
        private bool AcceptSequence(Frame f,Phone phone,bool peer)
        {
            var tr=Track(f.playerId);
            if (f.wire==1 && !double.IsNaN(f.seq)) {
                if (f.seq<0 || f.seq>65535 || Math.Floor(f.seq)!=f.seq) return false;
                int next=(int)f.seq, delta=(next-tr.sequence)&65535;
                if (tr.sequence>=0 && delta>=32768) return false;
                if (tr.sequence>=0 && delta==0 && !phone.neutral) {
                    if (peer) tr.usingPeer=true;
                    phone.seen=Time.unscaledTime;
                    return false;
                }
                tr.sequence=next;
            } else if (HasPeerInput(f.playerId) && OutputNow-tr.live.lastHeard<.62) return false;
            tr.usingPeer=peer;
            return true;
        }
        private bool TryPeerInput(byte[] b,string player,out Frame frame)
        {
            frame=null;
            if (b.Length<6 || b[0]!=1 || (b[3]&192)!=0) return false;
            int flags=b[3];
            bool timed=(flags&32)!=0;
            if (timed && !features.Contains("input-time")) return false;
            int length=6+((flags&1)!=0?4:0)+((flags&2)!=0?2:0)+((flags&4)!=0?6:0)+
                ((flags&8)!=0?6:0)+((flags&16)!=0?8:0)+(timed?4:0);
            if (b.Length!=length) return false;
            var controls=new Controls { axes=new float[4],buttons=new float[16] };
            int mask=b[4]|b[5]<<8, offset=6;
            for(int i=0;i<16;i++) controls.buttons[i]=(mask>>i)&1;
            if ((flags&1)!=0) for(int i=0;i<4;i++) {
                int value=unchecked((sbyte)b[offset++]);
                if (value==-128) return false;
                controls.axes[i]=value/127f;
            }
            if ((flags&2)!=0) {controls.buttons[6]=b[offset++]/255f;controls.buttons[7]=b[offset++]/255f;}
            int motionEnd=length-(timed?4:0);
            for(;offset<motionEnd;offset+=2) {
                int value=unchecked((short)(b[offset]|b[offset+1]<<8));
                int limit=(flags&16)!=0 && offset>=motionEnd-8 ? 32767 : 32700;
                if (Math.Abs(value)>limit) return false;
            }
            frame=new Frame {v=1, type="device-input",playerId=player,wire=1,seq=b[1]|b[2]<<8,input=controls,
                receivedAt=System.Diagnostics.Stopwatch.GetTimestamp()};
            if (timed) frame.at=(uint)(b[offset]|b[offset+1]<<8|b[offset+2]<<16|b[offset+3]<<24);
            return true;
        }
        private bool TryPeerFeedback(string player,string json)
        {
            return HasPeerInput(player) && tracks[player].live.pipe.SendControl(json);
        }
        private void ClosePath(PeerPath link)
        {
            if (link==null) return;
            link.ended=true;
            link.pipe?.Dispose();
            link.pipe=null;
        }
        private void TickPeers()
        {
            retire.Clear();
            foreach (var pair in tracks) {
                var tr=pair.Value;
                if (tr.pending!=null && (tr.pending.ended || OutputNow>tr.pending.deadline)) {
                    if (!tr.pending.ended) SendSignal(tr.pending,"{\"bye\":true}");
                    retire.Add(tr.pending); tr.pending=null;
                }
                if (tr.live!=null && tr.live.ended) {retire.Add(tr.live);tr.live=null;tr.usingPeer=false;}
            }
            foreach(var link in retire) ClosePath(link);
            retire.Clear();
        }
        private void RetirePeer(string player)
        {
            if (player==null || !tracks.TryGetValue(player,out var tr)) return;
            tracks.Remove(player);
            ClosePath(tr.pending);ClosePath(tr.live);
        }
        private void ClearPeers()
        {
            foreach(var id in new List<string>(tracks.Keys))RetirePeer(id);
        }
    }
}
