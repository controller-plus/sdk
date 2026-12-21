using System;
using UnityEngine;
using UnityEngine.InputSystem;

namespace ControllerPlus
{
    public sealed partial class ControllerPlusPicker
    {
        /// Use the direct phone API or the assigned gamepad's own motors, never both.
        /// Safe on keyboards, missing devices and platforms with no motor support.
        public void Pulse(Choice player, float low, float high, int milliseconds)
        {
            if (disposed || player == null || !devices.Contains(player) || player.IsKeyboard ||
                !player.Online || !player.Vibration || milliseconds<=0) return;
            low=Mathf.Clamp01(low); high=Mathf.Clamp01(high);
            milliseconds=Mathf.Clamp(milliseconds,20,300);
            float power=Mathf.Max(low,high);
            float now=Time.realtimeSinceStartup;
            // A contact held for many physics steps cannot extend its own deadline.
            // A stronger impact can replace the initial dash immediately.
            if (now<player.pulseReady && power<=player.pulsePower+.02f) {
                // Extend only the quiet period, never the running motor.
                player.pulseReady=Mathf.Max(player.pulseReady,now+.08f);
                return;
            }
            try {
                if (player.PhoneId!=null) hub.Rumble(player.PhoneId,low,high,milliseconds);
                else player.Pad.SetMotorSpeeds(low,high);
                player.pulseEnd=now+milliseconds*.001f;
                player.pulsePower=power;
                player.pulseReady=player.pulseEnd+.045f;
            } catch (NotSupportedException) { player.pulseEnd=0; }
              catch (InvalidOperationException) { player.pulseEnd=0; }
        }

        public void SetVibration(Choice player,bool enabled)
        {
            if (disposed || player==null || player.IsKeyboard || !devices.Contains(player)) return;
            player.Vibration=enabled;
            if (!enabled) Stop(player);
            else Pulse(player,.44f,.72f,145);
        }

        private void Stop(Choice d,bool cancel=true)
        {
            if (cancel) { d.pulseReady=0; d.pulsePower=0; }
            if (d.pulseEnd<=0) return;
            d.pulseEnd=0;
            if (!d.Online || d.IsKeyboard) return;
            try {
                if (d.PhoneId!=null) hub.StopFeedback(d.PhoneId,"vibration");
                else d.Pad.SetMotorSpeeds(0,0);
            } catch (NotSupportedException) { }
              catch (InvalidOperationException) { }
        }

        public void StopFeedback()
        {
            foreach (var d in devices) Stop(d);
        }
        private void TickFeedback()
        {
            foreach (var d in devices) {
                if (d.pulseEnd<=0 || d.pulseEnd>Time.realtimeSinceStartup) continue;
                // Phones already run a timed pulse. USB and virtual gamepads need an explicit stop.
                if (d.PhoneId!=null) d.pulseEnd=0;
                else Stop(d,false);
            }
        }
    }
}
