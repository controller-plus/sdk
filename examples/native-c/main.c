#define _POSIX_C_SOURCE 200809L
#include "controller_plus.h"
#include <math.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/select.h>
#include <time.h>
#include <unistd.h>

/* Node owns the authenticated host transport; C owns input, seats and the game. */
typedef struct { char id[TR_ID_SIZE]; float x,y,aim_x,aim_y; unsigned score; int down; } player;
static tr_hub hub;
static tr_roster roster;
static player players[2];
static volatile sig_atomic_t running=1;

static double seconds(void) {
    struct timespec stamp;
    clock_gettime(CLOCK_MONOTONIC,&stamp);
    return stamp.tv_sec+stamp.tv_nsec/1e9;
}
static void stop(int signal_number) { (void)signal_number; running=0; }
static player *find(const char *id) {
    for(size_t i=0;i<2;i++) if(strcmp(players[i].id,id)==0) return &players[i];
    return NULL;
}
static void lifecycle(void *context,tr_lifecycle event,const tr_player *seat) {
    (void)context;
    player *p=find(seat->id);
    if(event==TR_REMOVED) {
        tr_hub_forget(&hub,seat->id);
        if(p) memset(p,0,sizeof(*p));
    } else if(event==TR_LEAVE) {
        tr_hub_disconnect(&hub,seat->id);
        if(p) p->down=0;
    } else {
        if(!p) for(size_t i=0;i<2;i++) if(!players[i].id[0]) {
            p=&players[i]; strcpy(p->id,seat->id); p->x=8.0f+(float)i*12.0f; p->y=6.0f; break;
        }
        const char *view="{\"kind\":\"gamepad\",\"id\":\"native-controls\",\"title\":\"Native C\",\"completeControls\":true,\"captions\":{\"stick.left\":\"Move\",\"stick.right\":\"Aim\",\"face.south\":\"Score\"},\"hint\":\"Left stick: move · Right stick: aim · Bottom button: score\"}";
        char command[2048];
        if(tr_command_view(command,sizeof(command),seat->id,view,strlen(view))>0) puts(command);
    }
}
static void effect(player *p) {
    char command[2048],id[128];
    snprintf(id,sizeof(id),"score-%s-%u-cue",p->id,p->score);
    tr_feedback cue={0}; cue.mode=TR_FEEDBACK_CUE; cue.id=id; cue.cue="ui.confirm"; cue.volume=1;
    if(tr_command_feedback(command,sizeof(command),p->id,&cue)>0) puts(command);
    snprintf(id,sizeof(id),"score-%s-%u-rumble",p->id,p->score);
    tr_feedback rumble={0}; rumble.mode=TR_FEEDBACK_RUMBLE; rumble.id=id; rumble.low=.4f; rumble.high=.2f; rumble.duration_ms=100;
    if(tr_command_feedback(command,sizeof(command),p->id,&rumble)>0) puts(command);
}
static void frame(const char *json,size_t length) {
    tr_roster snapshot;
    int result=tr_decode_roster(json,length,&snapshot);
    if(result==1) { tr_roster_apply(&roster,&snapshot,lifecycle,NULL); return; }
    tr_host_event event;
    int recovered=0;
    if(tr_decode_event_with_recovery(json,length,&event,&recovered)==1 && (event.type==TR_HOST_DEVICE_INPUT || event.type==TR_HOST_DEVICE_LEFT)) {
        tr_packet packet=event.data.device;
        tr_hub_apply(&hub,&packet,seconds());
        player *p=find(packet.id);
        if(p) {
            int down=!packet.removed && packet.state.buttons[TR_SOUTH]>.5f;
            if(down && !p->down && !recovered) { p->score++; effect(p); }
            p->down=down;
        }
    }
}
static float clamp(float value,float low,float high) { return fmaxf(low,fminf(high,value)); }
static void step(double dt) {
    for(size_t i=0;i<2;i++) {
        player *p=&players[i]; if(!p->id[0]) continue;
        const tr_state *input=tr_hub_state(&hub,p->id,seconds()); if(!input) continue;
        float move[2]; tr_move_vector(input,0,move);
        p->x=clamp(p->x+move[0]*(float)dt*10,1,29);
        p->y=clamp(p->y+move[1]*(float)dt*6,1,10);
        p->aim_x=input->axes[2]; p->aim_y=input->axes[3];
    }
}
static void publish(void) {
    char state[4096],command[8192];
    size_t used=(size_t)snprintf(state,sizeof(state),"{\"players\":["); int comma=0;
    for(size_t i=0;i<2;i++) {
        player *p=&players[i]; if(!p->id[0]) continue;
        used+=(size_t)snprintf(state+used,sizeof(state)-used,"%s{\"id\":\"%s\",\"x\":%.3f,\"y\":%.3f,\"aimX\":%.3f,\"aimY\":%.3f,\"score\":%u}",comma?",":"",p->id,p->x,p->y,p->aim_x,p->aim_y,p->score); comma=1;
    }
    used+=(size_t)snprintf(state+used,sizeof(state)-used,"],\"screen\":\"");
    for(int y=0;y<12;y++) {
        for(int x=0;x<32;x++) {
            char cell=(y==0||y==11)?'-':(x==0||x==31)?'|':'.';
            for(size_t i=0;i<2;i++) if(players[i].id[0] && (int)players[i].x==x && (int)players[i].y==y) cell=(char)('1'+i);
            state[used++]=cell;
        }
        state[used++]='\\'; state[used++]='n';
    }
    used+=(size_t)snprintf(state+used,sizeof(state)-used,"\"}");
    if(tr_command_state(command,sizeof(command),state,used)>0) puts(command);
}
int main(void) {
    signal(SIGINT,stop); signal(SIGTERM,stop); setvbuf(stdout,NULL,_IOLBF,0);
    tr_hub_init(&hub,1.0);
    char *buffer=malloc(262145); if(!buffer) return 1;
    size_t used=0; double last=seconds(),published=last;
    while(running) {
        fd_set set; FD_ZERO(&set); FD_SET(STDIN_FILENO,&set); struct timeval timeout={0,20000};
        int available=select(STDIN_FILENO+1,&set,NULL,NULL,&timeout);
        if(available>0) {
            ssize_t count=read(STDIN_FILENO,buffer+used,262144-used);
            if(count<=0) break;
            used+=(size_t)count; size_t consumed=0;
            for(size_t i=0;i<used;i++) if(buffer[i]=='\n') {
                frame(buffer+consumed,i-consumed); consumed=i+1;
            }
            if(consumed) { memmove(buffer,buffer+consumed,used-consumed); used-=consumed; }
            if(used==262144) { fprintf(stderr,"Host frame exceeded the example buffer.\n"); running=0; }
        }
        double now=seconds(); step(fmin(.1,now-last)); last=now;
        if(now-published>=.1) { publish(); published=now; }
    }
    tr_hub_neutralize(&hub); free(buffer); return 0;
}
