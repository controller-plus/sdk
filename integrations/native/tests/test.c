#ifdef NDEBUG
#undef NDEBUG
#endif
#include "controller_plus.h"
#include <assert.h>
#include <math.h>
#include <string.h>
#include <stdio.h>
static int input_checks(void){const char *wire="{\"v\":1,\"type\":\"device-input\",\"playerId\":\"p1\",\"input\":{\"axes\":[-0.5,0,1,0],\"buttons\":[1,0,0,0,0,0,0.5,0,0,0,0,0,0,0,0,1]}}";tr_packet p;assert(tr_decode_host_frame(wire,strlen(wire),&p)==1);assert(!strcmp(p.id,"p1")&&p.state.axes[0]==-.5f&&p.state.buttons[0]==1);tr_hub hub;tr_hub_init(&hub,1);assert(!tr_hub_apply(&hub,&p,0));assert(tr_hub_state(&hub,"p1",.5)->buttons[0]==1);assert(tr_hub_state(&hub,"p1",1.1)->buttons[0]==0);tr_profile profile;tr_profile_default(&profile);profile.buttons[0]=1;profile.buttons[1]=0;tr_state mapped;assert(!tr_profile_apply(&profile,&p.state,&mapped));assert(mapped.buttons[1]==1&&mapped.buttons[0]==0);uint8_t binary[32];uint32_t sequence;assert(!tr_encode_input32(&p.state,42,binary));assert(!tr_decode_input32(binary,32,&mapped,&sequence)&&sequence==42&&fabsf(mapped.axes[0]+.5f)<.0001);binary[2]=9;assert(tr_decode_input32(binary,32,&mapped,&sequence)==-1);const char*bad="{\"v\":1,\"type\":\"device-input\",\"playerId\":\"p1\",\"input\":{\"axes\":[9,0,0,0],\"buttons\":[]}}";assert(tr_decode_host_frame(bad,strlen(bad),&p)==-1);const char*spoof="{\"v\":1,\"type\":\"player-event\",\"payload\":{\"type\":\"device-input\"}}";assert(tr_decode_host_frame(spoof,strlen(spoof),&p)==0);puts("Native SDK parser, mapping, timeout and binary round-trip checks passed");return 0;}

static void allocation_checks(void) {
    tr_hub hub;tr_hub_init(&hub,1);
    tr_state state={0};state.buttons[0]=1;char id[TR_ID_SIZE];
    assert(!tr_hub_update(&hub,"reserved",&state,0));
    tr_hub_disconnect(&hub,"reserved");
    assert(!tr_hub_update(&hub,"new",&state,1));
    assert(tr_hub_state(&hub,"reserved",1)!=NULL); /* Empty slots win over eviction. */
    tr_hub_init(&hub,1);
    for(int i=0;i<TR_MAX_DEVICES;i++){
        snprintf(id,sizeof(id),"p%d",i);assert(!tr_hub_update(&hub,id,&state,i));
    }
    assert(tr_hub_update(&hub,"full",&state,33)==-1);
    /* p20 disconnects first even though p3 has the older input timestamp. */
    tr_hub_disconnect(&hub,"p20");tr_hub_disconnect(&hub,"p3");
    tr_hub_disconnect(&hub,"p20"); /* Duplicate leave must not change age. */
    assert(!tr_hub_update(&hub,"next",&state,34));
    assert(tr_hub_state(&hub,"p20",34)==NULL&&tr_hub_state(&hub,"p3",34)!=NULL);
    assert(!tr_hub_update(&hub,"another",&state,35)&&tr_hub_state(&hub,"p3",35)==NULL);
    /* Stale input must not make a connected device eligible for eviction. */
    assert(tr_hub_state(&hub,"p1",100)->buttons[0]==0);
    assert(tr_hub_update(&hub,"still-full",&state,100)==-1);
    tr_hub_forget(&hub,"p1");assert(tr_hub_state(&hub,"p1",100)==NULL);
    tr_hub_forget(&hub,"missing");assert(!tr_hub_update(&hub,"released",&state,101));
    tr_hub_disconnect_all(&hub);
    for(int i=0;i<TR_MAX_DEVICES;i++)assert(!hub.devices[i].connected);
    for(int i=0;i<160;i++){
        snprintf(id,sizeof(id),"historical-%d",i);
        assert(!tr_hub_update(&hub,id,&state,102+i));
        assert(tr_hub_state(&hub,id,102+i)->buttons[0]==1);
        tr_hub_disconnect(&hub,id);
    }
    assert(!tr_hub_update(&hub,id,&state,300));
    tr_hub_forget(&hub,id);assert(tr_hub_state(&hub,id,300)==NULL);
}

typedef struct {tr_lifecycle kinds[16];char ids[16][TR_ID_SIZE];int count;} events;
static void record(void *context,tr_lifecycle event,const tr_player *player) {
    events *e=context;assert(e->count<16);
    e->kinds[e->count]=event;strcpy(e->ids[e->count++],player->id);
}
static void roster_checks(void) {
    const char *wire="{\"v\":1,\"type\":\"state\",\"room\":{\"players\":[{\"id\":\"p1\",\"name\":\"Ad\\u0131 \\\"Q\\\" \\ud83c\\udfae\",\"connected\":true},{\"id\":\"p2\",\"name\":\"Bo\",\"connected\":false}]}}";
    tr_roster roster={0},snapshot;events e={0};
    assert(tr_decode_roster(wire,strlen(wire),&snapshot)==1);
    assert(snapshot.count==2&&!strcmp(snapshot.players[0].name,"Ad\xc4\xb1 \"Q\" \xf0\x9f\x8e\xae"));
    assert(tr_roster_find(&snapshot,"p1")->connected);
    /* Half an emoji, first or second half, alone or before another escape: shown, not refused. */
    const char *halves="{\"v\":1,\"type\":\"state\",\"room\":{\"players\":[{\"id\":\"p1\",\"name\":\"A\\ud83d\",\"connected\":true},{\"id\":\"p2\",\"name\":\"\\ude00B\\ud83d\\n\\ud83d\\ud83d\\ude00\",\"connected\":true}]}}";
    tr_roster broken;assert(tr_decode_roster(halves,strlen(halves),&broken)==1&&broken.count==2);
    assert(!strcmp(broken.players[0].name,"A\xef\xbf\xbd"));
    assert(!strcmp(broken.players[1].name,"\xef\xbf\xbd" "B\xef\xbf\xbd" "\n\xef\xbf\xbd" "\xf0\x9f\x98\x80"));
    assert(!tr_roster_find(&snapshot,"p2")->connected&&tr_roster_find(&snapshot,"absent")==NULL);
    assert(!tr_roster_apply(&roster,&snapshot,record,&e));
    assert(e.count==1&&e.kinds[0]==TR_JOIN&&!strcmp(e.ids[0],"p1"));
    assert(!tr_roster_apply(&roster,&snapshot,record,&e)&&e.count==1);
    snapshot.players[1].connected=1;
    assert(!tr_roster_apply(&roster,&snapshot,record,&e)&&e.count==2&&e.kinds[1]==TR_RESUMED);
    tr_roster_disconnect(&roster,record,&e);
    assert(e.count==4&&e.kinds[2]==TR_LEAVE&&e.kinds[3]==TR_LEAVE);
    assert(!tr_roster_apply(&roster,&snapshot,record,&e));
    assert(e.count==6&&e.kinds[4]==TR_RESUMED&&e.kinds[5]==TR_RESUMED);
    snapshot.count=1;
    assert(!tr_roster_apply(&roster,&snapshot,record,&e));
    assert(e.count==8&&e.kinds[6]==TR_LEAVE&&e.kinds[7]==TR_REMOVED);
    snapshot.players[0].connected=0;
    assert(!tr_roster_apply(&roster,&snapshot,record,&e));
    snapshot.count=0;
    assert(!tr_roster_apply(&roster,&snapshot,record,&e));
    assert(e.count==10&&e.kinds[9]==TR_REMOVED);
    const char *duplicate="{\"v\":1,\"type\":\"state\",\"room\":{\"players\":[{\"id\":\"p1\",\"name\":\"A\",\"connected\":true},{\"id\":\"p1\",\"name\":\"B\",\"connected\":false}]}}";
    tr_roster before=snapshot;
    assert(tr_decode_roster(duplicate,strlen(duplicate),&snapshot)==-1);
    assert(!memcmp(&snapshot,&before,sizeof(snapshot)));
    const char *bad="{\"v\":1,\"type\":\"state\",\"room\":{\"players\":[{\"id\":\"p1\",\"name\":\"A\",\"connected\":1}]}}";
    assert(tr_decode_roster(bad,strlen(bad),&snapshot)==-1);
    char oversized[4096];size_t at=(size_t)snprintf(oversized,sizeof(oversized),"{\"v\":1,\"type\":\"state\",\"room\":{\"players\":[");
    for(int i=0;i<=TR_MAX_DEVICES;i++)at+=(size_t)snprintf(oversized+at,sizeof(oversized)-at,"%s{\"id\":\"p%d\",\"name\":\"A\",\"connected\":false}",i?",":"",i);
    at+=(size_t)snprintf(oversized+at,sizeof(oversized)-at,"]}}");
    assert(tr_decode_roster(oversized,at,&snapshot)==-1);
    const char *invitation="{\"v\":1,\"type\":\"join-token\",\"token\":\"example-token\",\"joinURL\":\"https://game.example/join#token=example-token\"}";
    tr_invitation link;
    assert(tr_decode_invitation(invitation,strlen(invitation),&link)==1&&strstr(link.join_url,link.token));
    invitation="{\"v\":1,\"type\":\"join-token\",\"token\":\"relay-example-token\"}";
    assert(tr_decode_invitation(invitation,strlen(invitation),&link)==1&&!link.join_url[0]);
    assert(tr_decode_roster(invitation,strlen(invitation),&snapshot)==0);
}
static void command_checks(void) {
    char json[1024];int n;
    tr_feedback cue={0};cue.mode=TR_FEEDBACK_CUE;cue.id="hit-1";cue.cue="game.hit";cue.volume=.75f;
    n=tr_command_feedback(json,sizeof(json),"p\"1",&cue);
    assert(n>0&&(size_t)n==strlen(json));
    assert(!strcmp(json,"{\"v\":1,\"type\":\"command\",\"command\":\"feedback\",\"payload\":{\"playerId\":\"p\\\"1\",\"id\":\"hit-1\",\"mode\":\"cue\",\"cue\":\"game.hit\",\"volume\":0.750000}}"));
    cue.mode=TR_FEEDBACK_RUMBLE;cue.low=.3f;cue.high=.1f;cue.duration_ms=150;
    assert(tr_command_feedback(json,sizeof(json),"p1",&cue)>0&&strstr(json,"\"durationMs\":150"));
    cue.mode=TR_FEEDBACK_STOP;cue.channel=TR_CHANNEL_VIBRATION;
    assert(tr_command_feedback(json,sizeof(json),"p1",&cue)>0&&strstr(json,"\"channel\":\"vibration\""));
    cue.id="bad id";assert(tr_command_feedback(json,sizeof(json),"p1",&cue)==-1&&!json[0]);
    cue.id=NULL;cue.mode=TR_FEEDBACK_RUMBLE;cue.low=NAN;
    assert(tr_command_feedback(json,sizeof(json),"p1",&cue)==-1&&!json[0]);
    cue.low=.5f;cue.duration_ms=5001;
    assert(tr_command_feedback(json,sizeof(json),"p1",&cue)==-1&&!json[0]);
    cue.duration_ms=100;
    assert(tr_command_feedback(json,5,"p1",&cue)==-1&&!json[0]);
    assert(tr_command_feedback(NULL,0,"p1",&cue)==-1);
    const char *view="{\"kind\":\"waiting\",\"text\":\"Ready\"}";
    assert(tr_command_view(json,sizeof(json),"p1",view,strlen(view))>0&&strstr(json,view));
    assert(tr_command_view(json,sizeof(json),"p1","[]",2)==-1&&!json[0]);
    const char *state="{\"round\":2}";
    assert(tr_command_state(json,sizeof(json),state,strlen(state))>0&&strstr(json,"\"state\":{\"round\":2}"));
    assert(tr_command_state(json,sizeof(json),"{}{}",4)==-1&&!json[0]);
    assert(tr_command_remove(json,sizeof(json),"p1")>0&&strstr(json,"\"command\":\"remove\""));
    assert(tr_command_remove(json,sizeof(json),"")==-1&&!json[0]);
}
static void instrument_checks(void) {
    char json[2048];
    const char *valid[]={"{}","{\"rpm\":0,\"shift\":true,\"stall\":false,\"lcd\":[\"LAP 2/3\",\"\",\" !~\"],\"attitude\":{\"roll\":-180,\"pitch\":90}}",
        "{\"rpm\":1,\"shift\":null,\"stall\":null,\"lcd\":null,\"attitude\":null}","{\"lcd\":[\"12345678901234567890\"],\"attitude\":{\"pitch\":-90,\"roll\":180}}",
        "{\"lcd\":[\"\\u0041\\\"\\\\\"],\"r\\u0070m\":0.5}",
        "{\"charge\":{\"face.south\":0.65}}","{\"charge\":null}","{\"charge\":{}}","{\"rpm\":1, \"charge\" : { \"shoulder.right\":0 , \"menu.select\":1,\"face.west\":0.5,\"face.north\":1e-3 } }"};
    for(size_t i=0;i<sizeof(valid)/sizeof(valid[0]);i++){
        int n=tr_command_instruments(json,sizeof(json),"p\"1",valid[i],strlen(valid[i]));
        assert(n>0&&(size_t)n==strlen(json)&&strstr(json,"\"command\":\"instruments\"")&&strstr(json,"\"playerId\":\"p\\\"1\"")&&strstr(json,valid[i]));
    }
    const char *invalid[]={"[]","null","{}{}","{\"speed\":1}","{\"rpm\":true}","{\"rpm\":-0.01}","{\"rpm\":1.01}","{\"rpm\":1e999}",
        "{\"shift\":1}","{\"stall\":\"false\"}","{\"lcd\":\"LAP\"}","{\"lcd\":[\"1\",\"2\",\"3\",\"4\"]}","{\"lcd\":[1]}",
        "{\"lcd\":[\"123456789012345678901\"]}","{\"lcd\":[\"bad\\n\"]}","{\"lcd\":[\"\\u0000\"]}","{\"lcd\":[\"\\u007f\"]}","{\"lcd\":[\"\\u00e9\"]}",
        "{\"attitude\":[]}","{\"attitude\":{\"roll\":0}}","{\"attitude\":{\"roll\":181,\"pitch\":0}}","{\"attitude\":{\"roll\":0,\"pitch\":91}}",
        "{\"attitude\":{\"roll\":0,\"pitch\":0,\"yaw\":0}}","{\"attitude\":{\"roll\":false,\"pitch\":0}}","{\"rpm\":0,\"rpm\":1}",
        "{\"charge\":0.5}","{\"charge\":[0.5]}","{\"charge\":{\"face.south\":1.01}}","{\"charge\":{\"face.south\":-0.1}}","{\"charge\":{\"face.south\":\"1\"}}","{\"charge\":{\"face.south\":null}}",
        "{\"charge\":{\"trigger.left\":0.5}}","{\"charge\":{\"stick.left.press\":0.5}}","{\"charge\":{\"face.south\":0,\"face.south\":1}}",
        "{\"charge\":{\"face.south\":0,\"face.east\":0,\"face.west\":0,\"face.north\":0,\"menu.select\":0}}"};
    for(size_t i=0;i<sizeof(invalid)/sizeof(invalid[0]);i++){
        strcpy(json,"unchanged");
        assert(tr_command_instruments(json,sizeof(json),"p1",invalid[i],strlen(invalid[i]))==-1&&!json[0]);
    }
    assert(tr_command_instruments(json,8,"p1","{}",2)==-1&&!json[0]);
    assert(tr_command_instruments(json,sizeof(json),"","{}",2)==-1&&!json[0]);
    assert(tr_command_instruments(NULL,0,"p1","{}",2)==-1);
    assert(tr_command_instruments(json,sizeof(json),"p1",NULL,0)==-1&&!json[0]);
}
static void event_checks(void) {
    tr_host_event event={0},before;
    const char *input="{\"v\":1,\"type\":\"device-input\",\"playerId\":\"p1\",\"input\":{\"axes\":[0,0,1,-1],\"buttons\":[1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]}}";
    assert(tr_decode_event(input,strlen(input),&event)==1&&event.type==TR_HOST_DEVICE_INPUT);
    assert(!strcmp(event.data.device.id,"p1")&&event.data.device.state.axes[3]==-1&&event.data.device.state.buttons[0]==1);
    const char *left="{\"v\":1,\"type\":\"device-left\",\"playerId\":\"p1\"}";
    assert(tr_decode_event(left,strlen(left),&event)==1&&event.type==TR_HOST_DEVICE_LEFT&&event.data.device.removed);
    const char *invite="{\"v\":1,\"type\":\"join-token\",\"token\":\"new\",\"joinURL\":\"https://game.example/join#token=new\"}";
    assert(tr_decode_event(invite,strlen(invite),&event)==1&&event.type==TR_HOST_INVITATION&&strstr(event.data.invitation.join_url,"token=new"));
    invite="{\"v\":1,\"type\":\"join-token\",\"token\":\"new\"}";
    assert(tr_decode_event(invite,strlen(invite),&event)==1&&!event.data.invitation.join_url[0]);
    const char *vote="{\"v\":1,\"type\":\"player-event\",\"playerId\":\"p1\",\"event\":\"vote\",\"payload\":{\"choice\":\"r\\u00e9ady\",\"nested\":[{},true]}}";
    assert(tr_decode_event(vote,strlen(vote),&event)==1&&event.type==TR_HOST_PLAYER_EVENT);
    /* A frame type longer than any of ours is skipped, not reported as malformed. */
    const char *future="{\"v\":1,\"type\":\"some-future-frame-type-with-a-long-name\",\"x\":1}";
    assert(tr_decode_event(future,strlen(future),&event)==0);
    assert(!strcmp(event.data.player.player_id,"p1")&&!strcmp(event.data.player.event,"vote"));
    const char *body=strstr(vote,"{\"choice\"");
    assert(event.data.player.payload_json==body&&event.data.player.payload_length==strlen(body)-1);
    const char *statuses[]={"played","fallback","unavailable","rate_limited"};char receipt[512];
    for(int i=0;i<4;i++){
        snprintf(receipt,sizeof(receipt),"{\"v\":1,\"type\":\"player-event\",\"playerId\":\"p1\",\"event\":\"feedback-result\",\"payload\":{\"id\":\"hit-42\",\"status\":\"%s\"}}",statuses[i]);
        assert(tr_decode_event(receipt,strlen(receipt),&event)==1&&event.type==TR_HOST_FEEDBACK_RESULT);
        assert(!strcmp(event.data.player.receipt.id,"hit-42")&&event.data.player.receipt.status==(tr_feedback_status)i);
    }
    /* The host forwards invalid receipts as ordinary events, without a typed result. */
    const char *raw="{\"v\":1,\"type\":\"player-event\",\"playerId\":\"p1\",\"event\":\"feedback-result\",\"payload\":{\"id\":\"bad id\",\"status\":\"unknown\"}}";
    assert(tr_decode_event(raw,strlen(raw),&event)==1&&event.type==TR_HOST_PLAYER_EVENT);
    before=event;
    const char *other="{\"v\":1,\"type\":\"state\",\"room\":{\"players\":[]}}";
    assert(tr_decode_event(other,strlen(other),&event)==0&&!memcmp(&before,&event,sizeof(event)));
    const char *invalid[]={"{", "{\"v\":2,\"type\":\"device-left\",\"playerId\":\"p1\"}",
        "{\"v\":1,\"type\":\"device-left\",\"playerId\":\"\"}","{\"v\":1,\"type\":\"device-input\",\"playerId\":\"p1\",\"input\":{}}",
        "{\"v\":1,\"type\":\"player-event\",\"playerId\":\"p1\",\"event\":\"vote\",\"payload\":[]}",
        "{\"v\":1,\"type\":\"player-event\",\"playerId\":\"p1\",\"event\":\"bad event\",\"payload\":{}}",
        "{\"v\":1,\"type\":\"join-token\",\"token\":\"\"}"};
    for(size_t i=0;i<sizeof(invalid)/sizeof(invalid[0]);i++){
        assert(tr_decode_event(invalid[i],strlen(invalid[i]),&event)==-1&&!memcmp(&before,&event,sizeof(event)));
    }
    assert(tr_decode_event(input,262145,&event)==-1&&!memcmp(&before,&event,sizeof(event)));
    assert(tr_decode_event(input,strlen(input),NULL)==-1);
}
static void edge_checks(void) {
    tr_button_edges edges={0};tr_state sample={0};
    assert(!tr_button_edges_update(&edges,&sample));
    sample.buttons[TR_SOUTH]=1;assert(!tr_button_edges_update(&edges,&sample));
    assert(!tr_button_edges_update(&edges,&sample)); /* Held refresh is not a second press. */
    sample.buttons[TR_SOUTH]=0;assert(!tr_button_edges_update(&edges,&sample));
    /* A complete tap between two game frames must still be consumed once. */
    assert(tr_button_edges_take(&edges,TR_SOUTH)==1&&tr_button_edges_take(&edges,TR_SOUTH)==0);
    for(int i=0;i<3;i++){
        sample.buttons[TR_SOUTH]=1;sample.buttons[TR_START]=.5f;assert(!tr_button_edges_update(&edges,&sample));
        memset(&sample,0,sizeof(sample));assert(!tr_button_edges_update(&edges,&sample));
    }
    assert(tr_button_edges_take(&edges,TR_SOUTH)==3&&tr_button_edges_take(&edges,TR_START)==3);
    tr_button_edges before=edges;sample.buttons[0]=NAN;
    assert(tr_button_edges_update(&edges,&sample)==-1&&!memcmp(&before,&edges,sizeof(edges)));
    sample.buttons[0]=1;edges.pending[0]=UINT32_MAX;
    assert(!tr_button_edges_update(&edges,&sample)&&tr_button_edges_take(&edges,TR_SOUTH)==UINT32_MAX);
    assert(tr_button_edges_take(&edges,(enum tr_button)-1)==0&&tr_button_edges_take(NULL,TR_SOUTH)==0);
}
static void timing_checks(void) {
    tr_input_clock clock={0};tr_clock_estimate estimate;
    assert(!tr_input_clock_read(&clock,&estimate));
    assert(tr_input_clock_sample(&clock,100,1000,1,1,0)==1000);
    assert(tr_input_clock_sample(&clock,110,1015,1,2,0)==1010);
    assert(tr_input_clock_read(&clock,&estimate)&&estimate.offset_ms==900&&estimate.jitter_ms==5&&estimate.samples==2);
    assert(tr_input_clock_sample(&clock,110,1020,1,2,0)==1020&&clock.count==2);
    assert(tr_input_clock_sample(&clock,105,1020,1,1,0)==1020&&clock.count==2);
    for(int i=3;i<200;i++)tr_input_clock_sample(&clock,100+i*10,1000+i*10,1,i,0);
    assert(clock.count==128);
    tr_input_clock_sample(&clock,20000,20900,1,200,0);
    assert(clock.count==1); /* Old samples leave the ten-second window. */
    tr_input_clock_sample(&clock,2,21000,1,201,0);assert(clock.count==1&&clock.source==2);
    tr_input_clock_sample(&clock,3,1,1,202,0);assert(clock.count==1); /* receiver restart */
    memset(&clock,0,sizeof(clock));
    tr_input_clock_sample(&clock,4294967290.0,1000,1,65535,1);
    assert(tr_input_clock_sample(&clock,4,1012,1,0,1)==1010&&clock.count==2);
    assert(clock.source==4294967300.0);
    tr_input_clock_sample(&clock,5,5000,1,1,1);assert(clock.count==1); /* discontinuity */
    tr_input_clock before=clock;
    assert(isnan(tr_input_clock_sample(&clock,NAN,2,0,0,0))&&!memcmp(&before,&clock,sizeof(clock)));
    assert(isnan(tr_input_clock_sample(&clock,2,2,1,65536,1)));
    tr_packet p={0};strcpy(p.id,"timed");p.time_kind=TR_TIME_SOURCE;p.time=100;p.has_sequence=1;p.sequence=1;
    tr_hub hub;tr_hub_init(&hub,1);double time;
    assert(!tr_hub_apply(&hub,&p,1)&&tr_hub_input_time(&hub,"timed",&time)&&time==1000);
    p.time=110;p.sequence=2;assert(!tr_hub_apply(&hub,&p,1.015));
    assert(tr_hub_input_time(&hub,"timed",&time)&&fabs(time-1010)<1e-6);
    assert(tr_hub_clock(&hub,"timed",&estimate)&&estimate.samples==2);
    tr_hub_disconnect(&hub,"timed");assert(!tr_hub_clock(&hub,"timed",&estimate));
    assert(!tr_hub_apply(&hub,&p,2)&&tr_hub_clock(&hub,"timed",&estimate)&&estimate.samples==1);
    p.time_kind=TR_TIME_NONE;assert(!tr_hub_apply(&hub,&p,2.1)&&tr_hub_input_time(&hub,"timed",&time)&&time==2100);
    char json[1024];
    const char *base="{\"v\":1,\"type\":\"device-input\",\"playerId\":\"p1\",\"input\":{\"axes\":[0,0,0,0],\"buttons\":[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]},";
    const char *good[]={"\"time\":12}","\"at\":4294967295,\"seq\":65535,\"wire\":1}"};
    for(int i=0;i<2;i++){snprintf(json,sizeof(json),"%s%s",base,good[i]);assert(tr_decode_host_frame(json,strlen(json),&p)==1&&p.time_kind==(i?TR_TIME_SOURCE:TR_TIME_HOST));}
    const char *bad[]={"\"at\":-1}","\"time\":true}","\"time\":1,\"at\":1}","\"at\":1,\"seq\":1.5}","\"at\":1,\"seq\":65536,\"wire\":1}"};
    for(size_t i=0;i<sizeof(bad)/sizeof(*bad);i++){snprintf(json,sizeof(json),"%s%s",base,bad[i]);tr_packet saved=p;assert(tr_decode_host_frame(json,strlen(json),&p)==-1&&!memcmp(&saved,&p,sizeof(p)));}
}
static void extension_checks(void) {
    tr_host_event event={0};char json[2048];
    const char *tilts[]={"on","off","needs-permission","denied","unavailable"};
    for(int i=0;i<5;i++){
        snprintf(json,sizeof(json),"{\"v\":1,\"type\":\"status\",\"playerId\":\"p1\",\"motion\":{\"tilt\":\"%s\",\"receiving\":true}}",tilts[i]);
        assert(tr_decode_event(json,strlen(json),&event)==1&&event.type==TR_HOST_MOTION_STATE&&event.data.motion.motion.tilt==(tr_tilt)i&&event.data.motion.motion.receiving);
    }
    const char *statuses[]={"shown","fallback","unsupported"};
    for(int i=0;i<3;i++){
        snprintf(json,sizeof(json),"{\"v\":1,\"type\":\"view-result\",\"playerId\":\"p1\",\"id\":\"round-1\",\"status\":\"%s\"}",statuses[i]);
        assert(tr_decode_event(json,strlen(json),&event)==1&&event.type==TR_HOST_VIEW_RESULT&&event.data.view.status==(tr_view_status)i);
    }
    tr_host_event saved=event;
    const char *invalid[]={"{\"v\":1,\"type\":\"status\",\"playerId\":\"p1\",\"motion\":{\"tilt\":\"on\",\"receiving\":1}}",
        "{\"v\":1,\"type\":\"status\",\"playerId\":\"p1\",\"motion\":{\"tilt\":\"bad\",\"receiving\":false}}",
        "{\"v\":1,\"type\":\"view-result\",\"playerId\":\"p1\",\"id\":\"\",\"status\":\"shown\"}"};
    for(size_t i=0;i<sizeof(invalid)/sizeof(*invalid);i++)assert(tr_decode_event(invalid[i],strlen(invalid[i]),&event)==-1&&!memcmp(&event,&saved,sizeof(event)));
    const char *valid[]={"{\"surface\":\"round\"}","{\"surface\":\"round\",\"parts\":{\"score\":{\"title\":null,\"text\":\"Perfect\"}},\"keys\":{\"hit\":{\"badge\":\"100\",\"badgeTone\":\"good\",\"label\":null,\"selected\":true,\"disabled\":false,\"color\":\"#aA22ff88\"}}}"};
    for(size_t i=0;i<sizeof(valid)/sizeof(*valid);i++)assert(tr_command_patch_surface(json,sizeof(json),"p1",valid[i],strlen(valid[i]))>0&&strstr(json,"\"command\":\"surface-patch\""));
    const char *bad[]={"{}","[]","{\"surface\":\"round\",\"extra\":1}","{\"surface\":\"round\",\"parts\":{\"score\":{\"sub\":1}}}",
        "{\"surface\":\"round\",\"keys\":{\"hit\":{\"disabled\":1}}}","{\"surface\":\"round\",\"keys\":{\"constructor\":{}}}",
        "{\"surface\":\"round\",\"keys\":{\"hit\":{\"color\":\"red\"}}}","{\"surface\":\"round\",\"keys\":{\"hit\":{\"badgeTone\":\"bad\"}}}",
        "{\"surface\":\"round\",\"keys\":{\"hit\":{\"label\":false}}}",
        "{\"surface\":\"round\",\"keys\":{\"hit\":{\"label\":\"a\",\"l\\u0061bel\":\"b\"}}}",
        "{\"surface\":\"round\",\"keys\":{\"hit\":{},\"h\\u0069t\":{}}}"};
    for(size_t i=0;i<sizeof(bad)/sizeof(*bad);i++)assert(tr_command_patch_surface(json,sizeof(json),"p1",bad[i],strlen(bad[i]))==-1&&!json[0]);
    assert(tr_command_patch_surface(json,5,"p1",valid[0],strlen(valid[0]))==-1&&!json[0]);
    const char *view="{\"kind\":\"gamepad\",\"id\":\"round-1\",\"layout\":\"compact\",\"move\":\"dpad\",\"buttons\":[{\"id\":\"face.south\",\"label\":\"Jump\"}],\"captions\":{\"stick.left\":\"Move\"},\"start\":true}";
    assert(tr_command_view(json,sizeof(json),"p1",view,strlen(view))>0&&strstr(json,view));
    view="{\"kind\":\"gamepad\",\"id\":\"\"}";assert(tr_command_view(json,sizeof(json),"p1",view,strlen(view))==-1&&!json[0]);
}
static void surface_patch_checks(void){
    char json[16385],output[16385];
    const struct {const char *prefix,*suffix;size_t maximum;} fields[]={
        {"{\"parts\":{\"score\":{\"title\":\"","\"}}}",80},
        {"{\"parts\":{\"score\":{\"text\":\"","\"}}}",512},
        {"{\"parts\":{\"score\":{\"sub\":\"","\"}}}",256},
        {"{\"keys\":{\"hit\":{\"label\":\"","\"}}}",96},
        {"{\"parts\":{\"score\":{\"meter\":{\"label\":\"","\"}}}}",24},
        {"{\"parts\":{\"score\":{\"flash\":{\"text\":\"","\"}}}}",120},
        {"{\"parts\":{\"score\":{\"flash\":{\"id\":\"","\"}}}}",40},
        {"{\"keys\":{\"hit\":{\"badge\":\"","\"}}}",12}
    };
    const struct {const char *text;size_t units;} symbols[]={
        {"x",1},{"\xe7\x95\x8c",1},{"\xf0\x9f\x8e\xae",2},{"\\ud83c\\udfae",2}
    };
    for(size_t i=0;i<sizeof(fields)/sizeof(*fields);i++)for(size_t j=0;j<sizeof(symbols)/sizeof(*symbols);j++){
        for(int extra=0;extra<=1;extra++){
            size_t used=(size_t)snprintf(json,sizeof(json),"{\"surface\":\"round\",%s",fields[i].prefix+1);
            for(size_t k=0;k<fields[i].maximum/symbols[j].units;k++){
                size_t bytes=strlen(symbols[j].text);memcpy(json+used,symbols[j].text,bytes);used+=bytes;
            }
            if(extra)json[used++]='x';
            strcpy(json+used,fields[i].suffix);
            int result=tr_command_patch_surface(output,sizeof(output),"p1",json,strlen(json));
            if(extra)assert(result==-1&&!output[0]);else assert(result>0&&strstr(output,json));
        }
    }
    const char *valid[]={
        "{\"meter\":{},\"flash\":{}}", "{\"meter\":{\"value\":0,\"max\":1e9},\"flash\":{\"tone\":\"bad\",\"id\":\"\"}}",
        "{\"meter\":{\"max\":1},\"flash\":{\"tone\":\"dim\"}}", "{\"flash\":{\"tone\":\"alert\"}}", "{\"flash\":{\"tone\":\"normal\"}}",
        "{\"sub\":null,\"meter\":null,\"flash\":null}"
    };
    for(size_t i=0;i<sizeof(valid)/sizeof(*valid);i++){
        snprintf(json,sizeof(json),"{\"surface\":\"round\",\"parts\":{\"score\":%s}}",valid[i]);
        assert(tr_command_patch_surface(output,sizeof(output),"p1",json,strlen(json))>0);
    }
    const char *invalid[]={
        "{\"meter\":[]}", "{\"flash\":false}", "{\"meter\":{\"value\":-1}}", "{\"meter\":{\"value\":1e9.1}}",
        "{\"meter\":{\"value\":1000000001}}", "{\"meter\":{\"value\":true}}", "{\"meter\":{\"value\":null}}",
        "{\"meter\":{\"max\":0}}", "{\"meter\":{\"max\":1e309}}", "{\"meter\":{\"label\":null}}",
        "{\"flash\":{\"tone\":\"unknown\"}}", "{\"flash\":{\"text\":null}}", "{\"flash\":{\"id\":1}}",
        "{\"flash\":{\"extra\":null}}", "{\"meter\":{\"extra\":0}}", "{\"timer\":null}",
        "{\"meter\":{\"value\":1,\"v\\u0061lue\":2}}", "{\"flash\":{\"tone\":\"good\",\"t\\u006fne\":\"bad\"}}"
    };
    for(size_t i=0;i<sizeof(invalid)/sizeof(*invalid);i++){
        snprintf(json,sizeof(json),"{\"surface\":\"round\",\"parts\":{\"score\":%s}}",invalid[i]);
        assert(tr_command_patch_surface(output,sizeof(output),"p1",json,strlen(json))==-1&&!output[0]);
    }
    puts("Surface patches passed: expanded LCD fields, UTF-16 boundaries, replacements, clears and strict nested validation");
}
int main(void) {
    assert(!input_checks());allocation_checks();roster_checks();command_checks();instrument_checks();event_checks();edge_checks();timing_checks();extension_checks();surface_patch_checks();
    puts("Native SDK slot reuse, roster lifecycle, invitation, commands, instruments, host events and press edges passed");
    return 0;
}
