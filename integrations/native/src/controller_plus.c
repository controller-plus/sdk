#include "controller_plus.h"
#include <string.h>
#include <math.h>
#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>

typedef struct {const char *start,*end;} span;
static int numeric(span value,double*out);
static const char *space(const char*p,const char*end){while(p<end&&(*p==' '||*p=='\n'||*p=='\r'||*p=='\t'))p++;return p;}
static const char *string_end(const char*p,const char*end){if(p>=end||*p!='"')return NULL;p++;while(p<end){if((unsigned char)*p<32)return NULL;if(*p=='"')return p+1;if(*p=='\\'){p++;if(p>=end)return NULL;if(*p=='u'){for(int i=0;i<4;i++){p++;if(p>=end||!isxdigit((unsigned char)*p))return NULL;}}else if(!strchr("\"\\/bfnrt",*p))return NULL;}p++;}return NULL;}
static const char *skip(const char*p,const char*end,int depth){p=space(p,end);if(p>=end||depth>20)return NULL;if(*p=='"')return string_end(p,end);if(*p=='{'||*p=='['){int object=*p=='{';char close=object?'}':']';p=space(p+1,end);if(p<end&&*p==close)return p+1;while(p<end){if(object){p=string_end(p,end);if(!p)return NULL;p=space(p,end);if(p>=end||*p++!=':')return NULL;}p=skip(p,end,depth+1);if(!p)return NULL;p=space(p,end);if(p>=end)return NULL;if(*p==close)return p+1;if(*p++!=',')return NULL;p=space(p,end);}return NULL;}const char*start=p;while(p<end&&!strchr(",]} \n\r\t",*p))p++;if(p==start)return NULL;size_t n=(size_t)(p-start);if((n==4&&!memcmp(start,"true",4))||(n==5&&!memcmp(start,"false",5))||(n==4&&!memcmp(start,"null",4)))return p;double number;return numeric((span){start,p},&number)?p:NULL;}
/* Object-member lookup skips nested structures and strings; a value can never masquerade as a key. */
static int member(span object,const char*key,span*out){const char*p=space(object.start,object.end);if(p>=object.end||*p++!='{')return -1;int found=0;while((p=space(p,object.end))<object.end&&*p!='}'){const char*k=p,*ke=string_end(p,object.end);if(!ke)return -1;p=space(ke,object.end);if(p>=object.end||*p++!=':')return -1;p=space(p,object.end);const char*end=skip(p,object.end,0);if(!end)return -1;if((size_t)(ke-k-2)==strlen(key)&&!memcmp(k+1,key,strlen(key))){if(found)return -1;out->start=p;out->end=end;found=1;}p=space(end,object.end);if(p>=object.end)return -1;if(*p=='}')break;if(*p++!=',')return -1;}return found;}
static unsigned hex_digit(char c){return c<='9'?(unsigned)(c-'0'):(unsigned)(tolower((unsigned char)c)-'a'+10);}
static int codepoint(const char **cursor,const char *end,unsigned *out){
    const char *p=*cursor;unsigned n=0;
    if(end-p<4)return 0;
    for(int i=0;i<4;i++){if(!isxdigit((unsigned char)p[i]))return 0;n=(n<<4)|hex_digit(p[i]);}
    *cursor=p+4;*out=n;return 1;
}
static int text(span value,char*out,size_t size){
    if(!size||value.end-value.start<2||*value.start!='"'||value.end[-1]!='"')return 0;
    const char *p=value.start+1,*end=value.end-1;size_t n=0;
    while(p<end){
        unsigned c=(unsigned char)*p++;
        if(c<32)return 0;
        if(c=='\\'){
            if(p==end)return 0;
            c=(unsigned char)*p++;
            if(c=='u'){
                if(!codepoint(&p,end,&c))return 0;
                /* Half an emoji, as in a name cut to its length, is shown as the replacement
                   character. Refusing it would cost the game its whole room over one name. */
                if(c>=0xd800&&c<=0xdbff){
                    const char *next=p+2;unsigned low;
                    if(end-p>=6&&p[0]=='\\'&&p[1]=='u'&&codepoint(&next,end,&low)&&low>=0xdc00&&low<=0xdfff){
                        p=next;c=0x10000+((c-0xd800)<<10)+(low-0xdc00);
                    }else c=0xfffd;
                }else if(c>=0xdc00&&c<=0xdfff)c=0xfffd;
                if(!c)return 0; /* C strings cannot represent embedded NUL. */
                unsigned bytes=c<0x80?1:c<0x800?2:c<0x10000?3:4;
                if(n+bytes>=size)return 0;
                if(bytes==1)out[n++]=(char)c;
                else{
                    out[n++]=(char)((bytes==2?0xc0:bytes==3?0xe0:0xf0)|(c>>(6*(bytes-1))));
                    for(unsigned i=bytes-1;i>0;i--)out[n++]=(char)(0x80|((c>>(6*(i-1)))&63));
                }
                continue;
            }
            switch(c){case '"':case '\\':case '/':break;case 'b':c='\b';break;case 'f':c='\f';break;case 'n':c='\n';break;case 'r':c='\r';break;case 't':c='\t';break;default:return 0;}
        }
        if(n+1>=size)return 0;
        out[n++]=(char)c;
    }
    out[n]=0;return 1;
}
static int bounded_text(span value,char *out,size_t capacity,size_t maximum,int nonempty){
    if(!text(value,out,capacity))return 0;
    const unsigned char *p=(const unsigned char*)out;size_t units=0;
    while(*p){
        unsigned c=*p++;int bytes=0;
        if(c<0x80){}
        else if(c>=0xc2&&c<=0xdf){c&=31;bytes=1;}
        else if(c>=0xe0&&c<=0xef){c&=15;bytes=2;}
        else if(c>=0xf0&&c<=0xf4){c&=7;bytes=3;}
        else return 0;
        for(int i=0;i<bytes;i++){if((*p&0xc0)!=0x80)return 0;c=(c<<6)|(*p++&63);}
        if((bytes==1&&c<0x80)||(bytes==2&&c<0x800)||(bytes==3&&c<0x10000)||c>0x10ffff||(c>=0xd800&&c<=0xdfff))return 0;
        units+=c>0xffff?2:1;
    }
    return units<=maximum&&(!nonempty||units>0);
}
static int numeric(span value,double*out){const char*p=value.start;double n=0,fraction=0.1;int sign=1,exponent=0,es=1;if(p<value.end&&*p=='-'){sign=-1;p++;}if(p>=value.end||!isdigit((unsigned char)*p))return 0;if(*p=='0'&&p+1<value.end&&isdigit((unsigned char)p[1]))return 0;while(p<value.end&&isdigit((unsigned char)*p))n=n*10+(*p++-'0');if(p<value.end&&*p=='.'){p++;if(p>=value.end||!isdigit((unsigned char)*p))return 0;while(p<value.end&&isdigit((unsigned char)*p)){n+=(*p++-'0')*fraction;fraction*=.1;}}if(p<value.end&&(*p=='e'||*p=='E')){p++;if(p<value.end&&(*p=='+'||*p=='-')){es=*p=='-'?-1:1;p++;}if(p>=value.end||!isdigit((unsigned char)*p))return 0;while(p<value.end&&isdigit((unsigned char)*p)){if(exponent>400)return 0;exponent=exponent*10+(*p++-'0');}}if(p!=value.end)return 0;n=sign*n*pow(10,exponent*es);if(!isfinite(n))return 0;*out=n;return 1;}
static int vector(span value,float*out,int count,float low,float high){const char*p=space(value.start,value.end);if(p>=value.end||*p++!='[')return 0;for(int i=0;i<count;i++){p=space(p,value.end);const char*end=skip(p,value.end,0);double n;if(!end||!numeric((span){p,end},&n)||n<low||n>high)return 0;out[i]=(float)n;p=space(end,value.end);if(p>=value.end)return 0;if(i<count-1){if(*p++!=',')return 0;}else if(*p++!=']')return 0;}return space(p,value.end)==value.end;}
static int valid(const tr_state*s){if(!s)return 0;for(int i=0;i<4;i++)if(!isfinite(s->axes[i])||fabsf(s->axes[i])>1)return 0;for(int i=0;i<16;i++)if(!isfinite(s->buttons[i])||s->buttons[i]<0||s->buttons[i]>1)return 0;return 1;}
int tr_button_edges_apply(tr_button_edges *edges,const tr_state *state,int recovered){
    if(!edges||!valid(state))return -1;
    uint16_t held=0;
    for(int i=0;i<16;i++)if(state->buttons[i]>=.5f){
        uint16_t bit=(uint16_t)(1u<<i);held|=bit;
        if(!recovered && !(edges->held&bit) && edges->pending[i]<UINT32_MAX)edges->pending[i]++;
    }
    edges->held=held;return 0;
}
int tr_button_edges_update(tr_button_edges *edges,const tr_state *state){
    return tr_button_edges_apply(edges,state,0);
}
uint32_t tr_button_edges_take(tr_button_edges *edges,enum tr_button button){
    if(!edges||button<TR_SOUTH||button>TR_RIGHT)return 0;
    uint32_t count=edges->pending[button];edges->pending[button]=0;return count;
}
int tr_decode_host_frame(const char *json,size_t length,tr_packet *out){
    if(!json||!out||length>262144||!length)return -1;
    span root={json,json+length},field,input;const char *end=skip(json,json+length,0);
    if(!end||space(end,json+length)!=json+length)return -1;
    double version;char type[32];
    if(member(root,"v",&field)!=1||!numeric(field,&version)||version!=1||member(root,"type",&field)!=1||!text(field,type,sizeof(type)))return -1;
    if(strcmp(type,"device-input")&&strcmp(type,"device-left"))return 0;
    tr_packet packet={0};
    if(member(root,"playerId",&field)!=1||!text(field,packet.id,sizeof(packet.id))||!packet.id[0])return -1;
    packet.removed=!strcmp(type,"device-left");
    if(!packet.removed){
        if(member(root,"input",&input)!=1||member(input,"axes",&field)!=1||!vector(field,packet.state.axes,4,-1,1)||
           member(input,"buttons",&field)!=1||!vector(field,packet.state.buttons,16,0,1))return -1;
        int timed=member(root,"time",&field);
        if(timed<0)return -1;
        if(timed){
            if(!numeric(field,&packet.time)||packet.time<0||packet.time>9007199254740991.0)return -1;
            packet.time_kind=TR_TIME_HOST;
        }
        timed=member(root,"at",&field);
        if(timed<0)return -1;
        if(timed){
            if(packet.time_kind||!numeric(field,&packet.time)||packet.time<0||packet.time>9007199254740991.0)return -1;
            packet.time_kind=TR_TIME_SOURCE;
        }
        int seq=member(root,"seq",&field);
        if(seq<0)return -1;
        if(seq){
            if(!numeric(field,&packet.sequence)||packet.sequence<0||packet.sequence>9007199254740991.0||floor(packet.sequence)!=packet.sequence)return -1;
            packet.has_sequence=1;
        }
        int wire=member(root,"wire",&field);
        if(wire<0)return -1;
        if(wire){
            double value;if(!numeric(field,&value)||value!=1||(seq&&packet.sequence>65535))return -1;
            packet.wire_sequence=1;
        }
    }
    *out=packet;return 1;
}

void tr_hub_init(tr_hub*h,double timeout){if(!h)return;memset(h,0,sizeof(*h));h->timeout=timeout>0&&isfinite(timeout)?timeout:1;}
static tr_device *device(tr_hub*h,const char*id,int create){
    tr_device *free_slot=NULL,*oldest=NULL;
    for(int i=0;i<TR_MAX_DEVICES;i++){
        tr_device *slot=&h->devices[i];
        if(!strcmp(slot->id,id))return slot;
        if(!slot->id[0]){if(!free_slot)free_slot=slot;}
        else if(!slot->connected&&(!oldest||slot->disconnected_order<oldest->disconnected_order))oldest=slot;
    }
    if(!create)return NULL;
    tr_device *slot=free_slot?free_slot:oldest;
    if(slot){memset(slot,0,sizeof(*slot));strncpy(slot->id,id,TR_ID_SIZE-1);}
    return slot;
}
int tr_hub_update(tr_hub*h,const char*id,const tr_state*s,double now){if(!h||!id||!id[0]||strlen(id)>=TR_ID_SIZE||!valid(s)||!isfinite(now))return -1;tr_device*d=device(h,id,1);if(!d)return -1;d->state=*s;d->last_seen=now;d->input_time_ms=now*1000;d->connected=1;return 0;}
void tr_hub_disconnect(tr_hub*h,const char*id){if(!h||!id||!id[0])return;tr_device*d=device(h,id,0);if(d){memset(&d->state,0,sizeof(d->state));if(d->connected)d->disconnected_order=++h->disconnect_order;d->connected=0;memset(&d->clock,0,sizeof(d->clock));d->time_kind=TR_TIME_NONE;}}
void tr_hub_forget(tr_hub*h,const char*id){if(!h||!id||!id[0])return;tr_device*d=device(h,id,0);if(d)memset(d,0,sizeof(*d));}
void tr_hub_disconnect_all(tr_hub*h){if(h)for(int i=0;i<TR_MAX_DEVICES;i++)if(h->devices[i].id[0])tr_hub_disconnect(h,h->devices[i].id);}
int tr_hub_apply(tr_hub *h,const tr_packet *p,double now){
    if(!h||!p||!memchr(p->id,0,sizeof(p->id))||!p->id[0]||!isfinite(now)||!isfinite(now*1000))return -1;
    if(p->removed){tr_hub_disconnect(h,p->id);return 0;}
    if(p->time_kind<TR_TIME_NONE||p->time_kind>TR_TIME_SOURCE||
       (p->time_kind&&(!isfinite(p->time)||p->time<0||p->time>9007199254740991.0))||
       (p->has_sequence&&(!isfinite(p->sequence)||p->sequence<0||floor(p->sequence)!=p->sequence||p->sequence>(p->wire_sequence?65535:9007199254740991.0))))return -1;
    if(tr_hub_update(h,p->id,&p->state,now))return -1;
    tr_device *d=device(h,p->id,0);
    if(p->time_kind){
        if(d->time_kind!=p->time_kind)memset(&d->clock,0,sizeof(d->clock));
        d->time_kind=p->time_kind;
        d->input_time_ms=tr_input_clock_sample(&d->clock,p->time,now*1000,p->has_sequence,p->sequence,p->wire_sequence);
    }
    return 0;
}
int tr_hub_input_time(const tr_hub *h,const char *id,double *time_ms){
    if(!h||!id||!time_ms)return 0;
    for(int i=0;i<TR_MAX_DEVICES;i++)if(h->devices[i].connected&&!strcmp(h->devices[i].id,id)){
        *time_ms=h->devices[i].input_time_ms;return 1;
    }
    return 0;
}
int tr_hub_clock(const tr_hub *h,const char *id,tr_clock_estimate *estimate){
    if(!h||!id||!estimate)return 0;
    for(int i=0;i<TR_MAX_DEVICES;i++)if(h->devices[i].connected&&!strcmp(h->devices[i].id,id))
        return tr_input_clock_read(&h->devices[i].clock,estimate);
    return 0;
}
static int compare_double(const void *a,const void *b){double x=*(const double*)a,y=*(const double*)b;return (x>y)-(x<y);}
int tr_input_clock_read(const tr_input_clock *clock,tr_clock_estimate *estimate){
    if(!clock||!estimate||!clock->count||clock->count>128)return 0;
    double offsets[128];memcpy(offsets,clock->offsets,clock->count*sizeof(double));
    qsort(offsets,clock->count,sizeof(double),compare_double);
    estimate->offset_ms=offsets[0];estimate->jitter_ms=offsets[(size_t)ceil((clock->count-1)*.9)]-offsets[0];estimate->samples=clock->count;return 1;
}
double tr_input_clock_sample(tr_input_clock *clock,double at,double received,int has_sequence,double sequence,int wire_sequence){
    if(!clock||clock->count>128||!isfinite(at)||at<0||at>9007199254740991.0||!isfinite(received)||
       (has_sequence&&(!isfinite(sequence)||sequence<0||floor(sequence)!=sequence||sequence>(wire_sequence?65535:9007199254740991.0))))return NAN;
    if(has_sequence&&clock->has_sequence&&wire_sequence==clock->wire_sequence){
        double delta=sequence-clock->sequence;
        if(wire_sequence){delta=fmod(delta+65536,65536);if(delta>=32768)delta=-1;}
        if(delta<=0)return received;
    }
    double raw=fmod(at,4294967296.0),source=at;
    if(clock->count){
        double delta=raw-clock->raw;
        if(delta < -2147483648.0)delta+=4294967296.0;
        else if(delta>2147483648.0)delta-=4294967296.0;
        source=clock->source+delta;
        if(delta<0||received<clock->arrival||fabs((received-clock->arrival)-delta)>1000){memset(clock,0,sizeof(*clock));source=at;}
    }
    size_t count=0;
    for(size_t i=0;i<clock->count;i++)if(received-clock->received[i]<=10000){clock->received[count]=clock->received[i];clock->offsets[count++]=clock->offsets[i];}
    if(count==128){memmove(clock->received,clock->received+1,127*sizeof(double));memmove(clock->offsets,clock->offsets+1,127*sizeof(double));count--;}
    clock->received[count]=received;clock->offsets[count]=received-source;clock->count=count+1;
    clock->raw=raw;clock->source=source;clock->arrival=received;
    clock->has_sequence=has_sequence;clock->sequence=sequence;clock->wire_sequence=wire_sequence;
    tr_clock_estimate estimate;tr_input_clock_read(clock,&estimate);
    return fmin(received,source+estimate.offset_ms);
}

void tr_hub_neutralize(tr_hub*h){if(h)for(int i=0;i<TR_MAX_DEVICES;i++)memset(&h->devices[i].state,0,sizeof(tr_state));}
const tr_state *tr_hub_state(tr_hub*h,const char*id,double now){if(!h||!id)return NULL;tr_device*d=device(h,id,0);if(!d)return NULL;if(!d->connected||now-d->last_seen>h->timeout)memset(&d->state,0,sizeof(d->state));return &d->state;}
void tr_profile_default(tr_profile*p){if(!p)return;for(int i=0;i<16;i++)p->buttons[i]=i;for(int i=0;i<4;i++)p->axes[i]=i;p->deadzone=.12f;p->invert_y=0;}
static float dz(float value,float threshold){return fabsf(value)<threshold?0:copysignf((fabsf(value)-threshold)/(1-threshold),value);}
int tr_profile_apply(const tr_profile*p,const tr_state*in,tr_state*out){if(!p||!out||!valid(in)||!isfinite(p->deadzone)||p->deadzone<0||p->deadzone>.8f)return -1;tr_state result={0};for(int i=0;i<4;i++){if(p->axes[i]<0||p->axes[i]>3)return -1;result.axes[i]=dz(in->axes[p->axes[i]],p->deadzone)*(p->invert_y&&(i==1||i==3)?-1:1);}for(int i=0;i<16;i++){if(p->buttons[i]<0||p->buttons[i]>15)return -1;result.buttons[i]=in->buttons[p->buttons[i]];}*out=result;return 0;}
void tr_move_vector(const tr_state*s,float deadzone,float*out){if(!out)return;out[0]=out[1]=0;if(!valid(s))return;if(!isfinite(deadzone)||deadzone<0||deadzone>.8f)deadzone=.12f;out[0]=dz(s->axes[0],deadzone)+s->buttons[TR_RIGHT]-s->buttons[TR_LEFT];out[1]=dz(s->axes[1],deadzone)+s->buttons[TR_DOWN]-s->buttons[TR_UP];float length=hypotf(out[0],out[1]);if(length>1){out[0]/=length;out[1]/=length;}}
int tr_encode_input32(const tr_state*s,uint32_t seq,uint8_t*out){if(!out||!valid(s)||seq>0x7fffffff)return -1;out[0]='T';out[1]='R';out[2]=1;out[3]=1;for(int i=0;i<4;i++)out[4+i]=(uint8_t)(seq>>(8*i));for(int i=0;i<4;i++){uint16_t n=(uint16_t)(int16_t)lroundf(s->axes[i]*32767);out[8+i*2]=n&255;out[9+i*2]=n>>8;}for(int i=0;i<16;i++)out[16+i]=(uint8_t)lroundf(s->buttons[i]*255);return 0;}
int tr_decode_input32(const uint8_t*in,size_t length,tr_state*s,uint32_t*seq){if(!in||!s||!seq||length!=32||in[0]!='T'||in[1]!='R'||in[2]!=1||in[3]!=1)return -1;uint32_t n=0;for(int i=0;i<4;i++)n|=(uint32_t)in[4+i]<<(8*i);if(n>0x7fffffff)return -1;tr_state state={0};for(int i=0;i<4;i++){int16_t v=(int16_t)((uint16_t)in[8+i*2]|((uint16_t)in[9+i*2]<<8));if(v==-32768)return -1;state.axes[i]=v/32767.f;}for(int i=0;i<16;i++)state.buttons[i]=in[16+i]/255.f;*seq=n;*s=state;return 0;}

static int json_value(const char *json,size_t length,span *root){
    if(!json||!length||length>262144)return 0;
    const char *end=skip(json,json+length,0);
    if(!end||space(end,json+length)!=json+length)return 0;
    root->start=space(json,json+length);root->end=end;return 1;
}
static int frame_of_type(const char *json,size_t length,const char *type,span *root){
    span field;char actual[32];double version;
    if(!json_value(json,length,root)||member(*root,"v",&field)!=1||!numeric(field,&version)||version!=1||
       member(*root,"type",&field)!=1||!text(field,actual,sizeof(actual)))return -1;
    return !strcmp(actual,type);
}
int tr_decode_roster(const char *json,size_t length,tr_roster *out){
    if(!out)return -1;
    span root,room,players,field;int result=frame_of_type(json,length,"state",&root);
    if(result!=1)return result;
    if(member(root,"room",&room)!=1||member(room,"players",&players)!=1||*players.start!='[')return -1;
    tr_roster roster={0};const char *p=space(players.start+1,players.end);
    while(p<players.end&&*p!=']'){
        if(roster.count>=TR_MAX_DEVICES)return -1;
        const char *end=skip(p,players.end,0);if(!end)return -1;
        span entry={p,end};tr_player *player=&roster.players[roster.count];
        if(member(entry,"id",&field)!=1||!text(field,player->id,sizeof(player->id))||!player->id[0]||
           member(entry,"name",&field)!=1||!text(field,player->name,sizeof(player->name))||
           member(entry,"connected",&field)!=1)return -1;
        if(field.end-field.start==4&&!memcmp(field.start,"true",4))player->connected=1;
        else if(field.end-field.start!=5||memcmp(field.start,"false",5))return -1;
        for(size_t i=0;i<roster.count;i++)if(!strcmp(roster.players[i].id,player->id))return -1;
        roster.count++;p=space(end,players.end);
        if(p<players.end&&*p==',')p=space(p+1,players.end);
    }
    *out=roster;return 1;
}
int tr_decode_invitation(const char *json,size_t length,tr_invitation *out){
    if(!out)return -1;
    span root,field;int result=frame_of_type(json,length,"join-token",&root);
    if(result!=1)return result;
    tr_invitation invitation={0};
    if(member(root,"token",&field)!=1||!text(field,invitation.token,sizeof(invitation.token))||!invitation.token[0])return -1;
    result=member(root,"joinURL",&field);
    if(result<0||(result==1&&!text(field,invitation.join_url,sizeof(invitation.join_url))))return -1;
    *out=invitation;return 1;
}
static int feedback_id(const char *id);
static int event_name(const char *name){
    if(name[0]<'a'||name[0]>'z')return 0;
    for(size_t i=1;name[i];i++){
        char c=name[i];
        if((c>='a'&&c<='z')||(c>='0'&&c<='9')||c=='_'||c=='.'||c=='-')continue;
        return 0;
    }
    return 1;
}
int tr_decode_event_with_recovery(const char *json,size_t length,tr_host_event *out,int *recovered){
    if(!out)return -1;
    span root,field;char type[32];double version;
    /* The complete JSON and its version are checked even for other frame types. */
    if(!json||!json_value(json,length,&root)||member(root,"v",&field)!=1||!numeric(field,&version)||version!=1||
       member(root,"type",&field)!=1||*field.start!='"')return -1;
    /* A type name longer than any of ours is some other frame: skip it (0), as promised. */
    if(!text(field,type,sizeof(type)))return 0;
    tr_host_event event={0};
    int restored=0;
    if(!strcmp(type,"device-input")||!strcmp(type,"device-left")){
        if(tr_decode_host_frame(json,length,&event.data.device)!=1)return -1;
        event.type=event.data.device.removed?TR_HOST_DEVICE_LEFT:TR_HOST_DEVICE_INPUT;
        if(recovered && event.type==TR_HOST_DEVICE_INPUT){
            const int found=member(root,"recovered",&field);
            if(found<0)return -1;
            if(found){
                if(field.end-field.start==4 && !memcmp(field.start,"true",4))restored=1;
                else if(field.end-field.start!=5 || memcmp(field.start,"false",5))return -1;
            }
        }
    }else if(!strcmp(type,"join-token")){
        if(tr_decode_invitation(json,length,&event.data.invitation)!=1)return -1;
        event.type=TR_HOST_INVITATION;
    }else if(!strcmp(type,"status")){
        tr_motion_event *motion=&event.data.motion;span value;char tilt[24];
        int found=member(root,"motion",&value);if(found==0)return 0;
        if(found<0||member(root,"playerId",&field)!=1||!text(field,motion->player_id,sizeof(motion->player_id))||!motion->player_id[0]||
           member(value,"tilt",&field)!=1||!text(field,tilt,sizeof(tilt)))return -1;
        const char *states[]={"on","off","needs-permission","denied","unavailable"};int index;
        for(index=0;index<5;index++)if(!strcmp(tilt,states[index]))break;
        if(index==5||member(value,"receiving",&field)!=1)return -1;
        if(field.end-field.start==4&&!memcmp(field.start,"true",4))motion->motion.receiving=1;
        else if(field.end-field.start!=5||memcmp(field.start,"false",5))return -1;
        motion->motion.tilt=(tr_tilt)index;event.type=TR_HOST_MOTION_STATE;
    }else if(!strcmp(type,"view-result")){
        tr_view_result *view=&event.data.view;char status[16];
        if(member(root,"playerId",&field)!=1||!text(field,view->player_id,sizeof(view->player_id))||!view->player_id[0]||
           member(root,"id",&field)!=1||!bounded_text(field,view->id,sizeof(view->id),64,1)||
           member(root,"status",&field)!=1||!text(field,status,sizeof(status)))return -1;
        const char *states[]={"shown","fallback","unsupported"};int index;
        for(index=0;index<3;index++)if(!strcmp(status,states[index]))break;
        if(index==3)return -1;
        view->status=(tr_view_status)index;event.type=TR_HOST_VIEW_RESULT;
    }else if(!strcmp(type,"player-event")){
        tr_player_event *player=&event.data.player;
        span payload;
        if(member(root,"playerId",&field)!=1||!text(field,player->player_id,sizeof(player->player_id))||!player->player_id[0]||
           member(root,"event",&field)!=1||!text(field,player->event,sizeof(player->event))||!event_name(player->event)||
           member(root,"payload",&payload)!=1||*payload.start!='{')return -1;
        player->payload_json=payload.start;player->payload_length=(size_t)(payload.end-payload.start);
        event.type=TR_HOST_PLAYER_EVENT;
        if(!strcmp(player->event,"feedback-result")){
            tr_feedback_receipt receipt={0};char status[16];
            if(member(payload,"id",&field)==1&&text(field,receipt.id,sizeof(receipt.id))&&feedback_id(receipt.id)&&
               member(payload,"status",&field)==1&&text(field,status,sizeof(status))){
                const char *statuses[]={"played","fallback","unavailable","rate_limited"};
                for(int i=0;i<4;i++)if(!strcmp(status,statuses[i])){
                    receipt.status=(tr_feedback_status)i;player->receipt=receipt;event.type=TR_HOST_FEEDBACK_RESULT;break;
                }
            }
        }
    }else return 0;
    *out=event;
    if(recovered)*recovered=restored;
    return 1;
}
int tr_decode_event(const char *json,size_t length,tr_host_event *out){
    return tr_decode_event_with_recovery(json,length,out,NULL);
}
const tr_player *tr_roster_find(const tr_roster *roster,const char *id){
    if(!roster||!id||!id[0]||roster->count>TR_MAX_DEVICES)return NULL;
    for(size_t i=0;i<roster->count;i++)if(!strcmp(roster->players[i].id,id))return &roster->players[i];
    return NULL;
}
static int valid_roster(const tr_roster *roster){
    if(!roster||roster->count>TR_MAX_DEVICES)return 0;
    for(size_t i=0;i<roster->count;i++){
        const tr_player *p=&roster->players[i];
        if(!memchr(p->id,0,sizeof(p->id))||!p->id[0]||!memchr(p->name,0,sizeof(p->name))||(p->connected!=0&&p->connected!=1))return 0;
        for(size_t j=0;j<i;j++)if(!strcmp(p->id,roster->players[j].id))return 0;
    }
    return 1;
}
int tr_roster_apply(tr_roster *roster,const tr_roster *snapshot,tr_lifecycle_callback callback,void *context){
    if(!valid_roster(roster)||!valid_roster(snapshot))return -1;
    tr_roster previous=*roster;*roster=*snapshot;
    if(!callback)return 0;
    for(size_t i=0;i<previous.count;i++){
        const tr_player *old=&previous.players[i],*next=tr_roster_find(snapshot,old->id);
        tr_player offline=*old;offline.connected=0;
        if(old->connected&&(!next||!next->connected))callback(context,TR_LEAVE,&offline);
        if(!next)callback(context,TR_REMOVED,&offline);
    }
    for(size_t i=0;i<snapshot->count;i++){
        const tr_player *next=&snapshot->players[i],*old=tr_roster_find(&previous,next->id);
        if(next->connected&&(!old||!old->connected))callback(context,old?TR_RESUMED:TR_JOIN,next);
    }
    return 0;
}
void tr_roster_disconnect(tr_roster *roster,tr_lifecycle_callback callback,void *context){
    if(!valid_roster(roster))return;
    tr_roster previous=*roster;
    for(size_t i=0;i<roster->count;i++)roster->players[i].connected=0;
    if(callback)for(size_t i=0;i<previous.count;i++)if(previous.players[i].connected){
        previous.players[i].connected=0;callback(context,TR_LEAVE,&previous.players[i]);
    }
}

typedef struct {char *data;size_t capacity,length;int failed;} json_writer;
static json_writer writer(char *output,size_t capacity){
    json_writer w={output,capacity,0,!output||!capacity};
    if(output&&capacity)output[0]=0;
    return w;
}
static void append(json_writer *w,const char *text,size_t length){
    if(w->failed)return;
    if(length>=w->capacity-w->length){w->failed=1;return;}
    memcpy(w->data+w->length,text,length);w->length+=length;w->data[w->length]=0;
}
static void literal(json_writer *w,const char *text){append(w,text,strlen(text));}
static void quoted(json_writer *w,const char *text){
    literal(w,"\"");
    for(const unsigned char *p=(const unsigned char*)text;*p;p++){
        if(*p=='"'||*p=='\\'){literal(w,"\\");append(w,(const char*)p,1);}
        else if(*p<32){char escaped[7];snprintf(escaped,sizeof(escaped),"\\u%04x",(unsigned)*p);literal(w,escaped);}
        else append(w,(const char*)p,1);
    }
    literal(w,"\"");
}
static void unit_number(json_writer *w,float value){
    /* Integer formatting keeps JSON decimal points independent of the C locale. */
    unsigned n=(unsigned)lroundf(value*1000000);char number[16];
    snprintf(number,sizeof(number),"%u.%06u",n/1000000,n%1000000);literal(w,number);
}
static int finish(json_writer *w){
    if(w->failed||w->length>16384){if(w->data&&w->capacity)w->data[0]=0;return -1;}
    return (int)w->length;
}
static void command_start(json_writer *w,const char *command,const char *player_id){
    literal(w,"{\"v\":1,\"type\":\"command\",\"command\":");quoted(w,command);literal(w,",\"payload\":{");
    if(player_id){literal(w,"\"playerId\":");quoted(w,player_id);}
}
static int feedback_id(const char *id){
    if(!id||!id[0]||strlen(id)>64)return 0;
    for(size_t i=0;id[i];i++){
        unsigned char c=(unsigned char)id[i];
        if((c>='a'&&c<='z')||(c>='A'&&c<='Z')||(c>='0'&&c<='9'))continue;
        if(!i||(c!='.'&&c!='_'&&c!='-'))return 0;
    }
    return 1;
}
static int unit(float value){return isfinite(value)&&value>=0&&value<=1;}
int tr_command_feedback(char *output,size_t capacity,const char *player_id,const tr_feedback *f){
    json_writer w=writer(output,capacity);
    if(!player_id||!player_id[0]||!f||(f->id&&!feedback_id(f->id)))return -1;
    command_start(&w,"feedback",player_id);
    if(f->id){literal(&w,",\"id\":");quoted(&w,f->id);}
    if(f->mode==TR_FEEDBACK_CUE){
        if(!feedback_id(f->cue)||!unit(f->volume))goto invalid;
        literal(&w,",\"mode\":\"cue\",\"cue\":");quoted(&w,f->cue);literal(&w,",\"volume\":");unit_number(&w,f->volume);
    }else if(f->mode==TR_FEEDBACK_RUMBLE){
        if(!unit(f->low)||!unit(f->high)||f->duration_ms>5000)goto invalid;
        literal(&w,",\"mode\":\"rumble\",\"low\":");unit_number(&w,f->low);literal(&w,",\"high\":");unit_number(&w,f->high);
        char duration[16];snprintf(duration,sizeof(duration),"%u",f->duration_ms);literal(&w,",\"durationMs\":");literal(&w,duration);
    }else if(f->mode==TR_FEEDBACK_STOP){
        if(f->channel<TR_CHANNEL_ALL||f->channel>TR_CHANNEL_VIBRATION)goto invalid;
        const char *channels[]={"all","sound","vibration"};
        literal(&w,",\"mode\":\"stop\",\"channel\":");quoted(&w,channels[f->channel]);
    }else goto invalid;
    literal(&w,"}}");return finish(&w);
invalid:
    w.failed=1;return finish(&w);
}
int tr_command_view(char *output,size_t capacity,const char *player_id,const char *json,size_t length){
    json_writer w=writer(output,capacity);span root,kind,id;char view_id[257];
    if(!player_id||!player_id[0]||length>14000||!json_value(json,length,&root)||member(root,"kind",&kind)!=1||*kind.start!='"')return -1;
    int has_id=member(root,"id",&id);
    if(has_id<0||(has_id&&!bounded_text(id,view_id,sizeof(view_id),64,1)))return -1;
    command_start(&w,"view",player_id);literal(&w,",\"view\":");append(&w,json,length);literal(&w,"}}");return finish(&w);
}
static int is_literal(span value,const char *expected){
    size_t length=strlen(expected);
    return (size_t)(value.end-value.start)==length&&!memcmp(value.start,expected,length);
}
static int instrument_number(span value,double low,double high){
    double n;return numeric(value,&n)&&n>=low&&n<=high;
}
static int instrument_lcd(span value){
    if(*value.start!='[')return 0;
    const char *p=space(value.start+1,value.end);unsigned count=0;
    while(p<value.end&&*p!=']'){
        const char *end=skip(p,value.end,0);char line[21];
        if(!end||++count>3||!text((span){p,end},line,sizeof(line)))return 0;
        for(const unsigned char *c=(const unsigned char*)line;*c;c++)if(*c<32||*c>126)return 0;
        p=space(end,value.end);if(p<value.end&&*p==',')p=space(p+1,value.end);
    }
    return 1;
}
static int instrument_attitude(span value){
    if(*value.start!='{')return 0;
    const char *p=space(value.start+1,value.end);unsigned seen=0;
    while(p<value.end&&*p!='}'){
        const char *key_end=string_end(p,value.end);char key[6];
        if(!key_end||!text((span){p,key_end},key,sizeof(key)))return 0;
        p=space(key_end,value.end);if(p>=value.end||*p++!=':')return 0;
        p=space(p,value.end);const char *end=skip(p,value.end,0);if(!end)return 0;
        unsigned bit=!strcmp(key,"roll")?1:!strcmp(key,"pitch")?2:0;
        if(!bit||(seen&bit)||!instrument_number((span){p,end},bit==1?-180:-90,bit==1?180:90))return 0;
        seen|=bit;p=space(end,value.end);if(p<value.end&&*p==',')p=space(p+1,value.end);
    }
    return seen==3;
}
/* The rings round a game's own big buttons: up to four of the seven it can have there, 0 to 1. */
static int instrument_charge(span value){
    static const char *const buttons[]={"face.south","face.east","face.west","face.north","shoulder.left","shoulder.right","menu.select"};
    if(*value.start!='{')return 0;
    const char *p=space(value.start+1,value.end);unsigned seen=0,count=0;
    while(p<value.end&&*p!='}'){
        const char *key_end=string_end(p,value.end);char key[16];
        if(!key_end||!text((span){p,key_end},key,sizeof(key)))return 0;
        p=space(key_end,value.end);if(p>=value.end||*p++!=':')return 0;
        p=space(p,value.end);const char *end=skip(p,value.end,0);if(!end)return 0;
        unsigned bit=0;
        for(unsigned i=0;i<sizeof(buttons)/sizeof(*buttons);i++)if(!strcmp(key,buttons[i]))bit=1u<<i;
        if(!bit||(seen&bit)||++count>4||!instrument_number((span){p,end},0,1))return 0;
        seen|=bit;p=space(end,value.end);if(p<value.end&&*p==',')p=space(p+1,value.end);
    }
    return 1;
}
static int instrument_patch(span root){
    if(*root.start!='{')return 0;
    const char *p=space(root.start+1,root.end);unsigned seen=0;
    while(p<root.end&&*p!='}'){
        const char *key_end=string_end(p,root.end);char key[9];
        if(!key_end||!text((span){p,key_end},key,sizeof(key)))return 0;
        p=space(key_end,root.end);if(p>=root.end||*p++!=':')return 0;
        p=space(p,root.end);const char *end=skip(p,root.end,0);if(!end)return 0;
        span value={p,end};unsigned bit=0;int ok=0;
        if(!strcmp(key,"rpm")){bit=1;ok=instrument_number(value,0,1);}
        else if(!strcmp(key,"shift")){bit=2;ok=is_literal(value,"true")||is_literal(value,"false");}
        else if(!strcmp(key,"stall")){bit=4;ok=is_literal(value,"true")||is_literal(value,"false");}
        else if(!strcmp(key,"lcd")){bit=8;ok=instrument_lcd(value);}
        else if(!strcmp(key,"attitude")){bit=16;ok=instrument_attitude(value);}
        else if(!strcmp(key,"charge")){bit=32;ok=instrument_charge(value);}
        if(!bit||(seen&bit)||(!ok&&!is_literal(value,"null")))return 0;
        seen|=bit;p=space(end,root.end);if(p<root.end&&*p==',')p=space(p+1,root.end);
    }
    return 1;
}
int tr_command_instruments(char *output,size_t capacity,const char *player_id,const char *json,size_t length){
    json_writer w=writer(output,capacity);span root;
    if(!player_id||!player_id[0]||!json_value(json,length,&root)||!instrument_patch(root))return -1;
    command_start(&w,"instruments",player_id);literal(&w,",\"patch\":");append(&w,json,length);literal(&w,"}}");return finish(&w);
}
int tr_command_state(char *output,size_t capacity,const char *json,size_t length){
    json_writer w=writer(output,capacity);span root;
    if(!json_value(json,length,&root))return -1;
    command_start(&w,"state",NULL);literal(&w,"\"state\":");append(&w,json,length);literal(&w,"}}");return finish(&w);
}
int tr_command_remove(char *output,size_t capacity,const char *player_id){
    json_writer w=writer(output,capacity);
    if(!player_id||!player_id[0])return -1;
    command_start(&w,"remove",player_id);literal(&w,"}}");return finish(&w);
}

/* Walk already-validated JSON objects, decoding escaped member names. */
static int next_field(span object,const char **cursor,char *key,size_t capacity,span *value){
    const char *p=*cursor?*cursor:space(object.start+1,object.end);
    if(*object.start!='{')return -1;
    if(p>=object.end||*p=='}')return 0;
    const char *end=string_end(p,object.end);
    if(!end||!text((span){p,end},key,capacity))return -1;
    p=space(end,object.end);if(p>=object.end||*p++!=':')return -1;
    p=space(p,object.end);end=skip(p,object.end,0);if(!end)return -1;
    *value=(span){p,end};p=space(end,object.end);
    if(p<object.end&&*p==',')p=space(p+1,object.end);
    *cursor=p;return 1;
}
static int patch_id(span value,size_t maximum){
    char id[241];return bounded_text(value,id,sizeof(id),maximum,1)&&strcmp(id,"__proto__")&&strcmp(id,"constructor")&&strcmp(id,"prototype");
}
static int patch_display(span object,int meter){
    const char *cursor=NULL;char key[16],string[481];span value;unsigned seen=0;int result;
    while((result=next_field(object,&cursor,key,sizeof(key),&value))==1){
        unsigned bit=0;int ok=0;
        if(meter){
            if(!strcmp(key,"label")){bit=1;ok=bounded_text(value,string,sizeof(string),24,0);}
            else if(!strcmp(key,"value")){bit=2;ok=instrument_number(value,0,1e9);}
            else if(!strcmp(key,"max")){bit=4;ok=instrument_number(value,1,1e9);}
        }else{
            if(!strcmp(key,"text")){bit=1;ok=bounded_text(value,string,sizeof(string),120,0);}
            else if(!strcmp(key,"tone")){bit=2;ok=text(value,string,sizeof(string))&&(!strcmp(string,"normal")||!strcmp(string,"good")||!strcmp(string,"bad")||!strcmp(string,"alert")||!strcmp(string,"dim"));}
            else if(!strcmp(key,"id")){bit=4;ok=bounded_text(value,string,sizeof(string),40,0);}
        }
        if(!bit||(seen&bit)||!ok)return 0;
        seen|=bit;
    }
    return result==0;
}
static int patch_fields(span object,int keys){
    const char *cursor=NULL;char key[32],string[2049];span value;unsigned seen=0;int result;
    while((result=next_field(object,&cursor,key,sizeof(key),&value))==1){
        unsigned bit=0;int ok=0;
        if(!keys){
            if(!strcmp(key,"title")){bit=1;ok=bounded_text(value,string,sizeof(string),80,0);}
            else if(!strcmp(key,"text")){bit=2;ok=bounded_text(value,string,sizeof(string),512,0);}
            else if(!strcmp(key,"sub")){bit=4;ok=bounded_text(value,string,sizeof(string),256,0);}
            else if(!strcmp(key,"meter")){bit=8;ok=patch_display(value,1);}
            else if(!strcmp(key,"flash")){bit=16;ok=patch_display(value,0);}
        }
        if(keys){
            if(!strcmp(key,"label")){bit=1;ok=bounded_text(value,string,sizeof(string),96,0);}
            else if(!strcmp(key,"badge")){bit=2;ok=bounded_text(value,string,sizeof(string),12,0);}
            else if(!strcmp(key,"badgeTone")){bit=4;ok=text(value,string,sizeof(string))&&(!strcmp(string,"normal")||!strcmp(string,"alert")||!strcmp(string,"good"));}
            else if(!strcmp(key,"selected")||!strcmp(key,"disabled")){bit=!strcmp(key,"selected")?8:16;ok=is_literal(value,"true")||is_literal(value,"false");}
            else if(!strcmp(key,"color")){
                bit=32;ok=text(value,string,sizeof(string))&&(strlen(string)==7||strlen(string)==9)&&string[0]=='#';
                if(ok)for(size_t i=1;string[i];i++)if(!isxdigit((unsigned char)string[i]))ok=0;
            }
        }
        if(!bit||(seen&bit)||(!ok&&!is_literal(value,"null")))return 0;
        seen|=bit;
    }
    return result==0;
}
static int patch_targets(span object,int keys,size_t *count){
    const char *cursor=NULL;char id[161],ids[160][161];size_t local=0;span fields;int result;
    while((result=next_field(object,&cursor,id,sizeof(id),&fields))==1){
        /* Member names were decoded by next_field; check their UTF-16 length via a quoted span. */
        char quoted_id[1024];json_writer w=writer(quoted_id,sizeof(quoted_id));quoted(&w,id);
        if(++*count>160||!patch_id((span){quoted_id,quoted_id+w.length},40)||!patch_fields(fields,keys))return 0;
        for(size_t i=0;i<local;i++)if(!strcmp(ids[i],id))return 0;
        strcpy(ids[local++],id);
    }
    return result==0;
}
int tr_command_patch_surface(char *output,size_t capacity,const char *player_id,const char *json,size_t length){
    json_writer w=writer(output,capacity);span root,value;const char *cursor=NULL;char key[16];unsigned seen=0;size_t count=0;int result;
    if(!player_id||!player_id[0]||length>14000||!json_value(json,length,&root))return -1;
    while((result=next_field(root,&cursor,key,sizeof(key),&value))==1){
        unsigned bit=!strcmp(key,"surface")?1:!strcmp(key,"parts")?2:!strcmp(key,"keys")?4:0;
        if(!bit||(seen&bit)||(bit==1?!patch_id(value,60):!patch_targets(value,bit==4,&count)))return -1;
        seen|=bit;
    }
    if(result<0||!(seen&1))return -1;
    command_start(&w,"surface-patch",player_id);literal(&w,",\"patch\":");append(&w,json,length);literal(&w,"}}");return finish(&w);
}
