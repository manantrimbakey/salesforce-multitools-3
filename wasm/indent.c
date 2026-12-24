/*
 * Apex log indent / unindent and the stack trace index for wasm32, the same algorithms as
 * src/services/apexLogFormatter.ts and apexLogStack.ts (keep them in step; apexLogWasm.test.ts compares them). No libc: input and output live in linear memory.
 * Build with scripts/dev/build-wasm.sh, which writes wasm/apexlog.wasm.
 */
#include <wasm_simd128.h>
typedef __SIZE_TYPE__ size_t;
#define MAX_STACK 200000
static const char *const PAIRS[][2] = {
 {"EXECUTION_FINISHED","EXECUTION_STARTED"},{"CODE_UNIT_FINISHED","CODE_UNIT_STARTED"},{"METHOD_EXIT","METHOD_ENTRY"},{"CONSTRUCTOR_EXIT","CONSTRUCTOR_ENTRY"},
 {"SYSTEM_METHOD_EXIT","SYSTEM_METHOD_ENTRY"},{"SYSTEM_CONSTRUCTOR_EXIT","SYSTEM_CONSTRUCTOR_ENTRY"},{"VF_APEX_CALL_END","VF_APEX_CALL_START"},
 {"SOQL_EXECUTE_END","SOQL_EXECUTE_BEGIN"},{"SOSL_EXECUTE_END","SOSL_EXECUTE_BEGIN"},{"DML_END","DML_BEGIN"},{"DUPLICATE_DETECTION_END","DUPLICATE_DETECTION_BEGIN"},
 {"CUMULATIVE_PROFILING_END","CUMULATIVE_PROFILING_BEGIN"},{"CUMULATIVE_LIMIT_USAGE_END","CUMULATIVE_LIMIT_USAGE"},{"WF_RULE_EVAL_END","WF_RULE_EVAL_BEGIN"},
 {"WF_CRITERIA_END","WF_CRITERIA_BEGIN"},{"FLOW_START_INTERVIEWS_END","FLOW_START_INTERVIEWS_BEGIN"},{"FLOW_START_INTERVIEW_END","FLOW_START_INTERVIEW_BEGIN"},
 {"FLOW_ELEMENT_END","FLOW_ELEMENT_BEGIN"},{"FLOW_BULK_ELEMENT_END","FLOW_BULK_ELEMENT_BEGIN"}};
#define N (sizeof PAIRS / sizeof PAIRS[0])
static struct { int pair; const unsigned char *name; int len; } stack[MAX_STACK];
static int is_space(unsigned c){ return c==32 || (c>=9&&c<=13); }
static int is_digit(unsigned c){ return c>='0'&&c<='9'; }
static int eq(const char *s,const unsigned char *p,int n){ for(int i=0;i<n;i++) if(!s[i]||(unsigned char)s[i]!=p[i]) return 0; return !s[n]; }
extern unsigned char __heap_base;
__attribute__((export_name("base"))) unsigned char *base(void){ return &__heap_base; }

struct event { const unsigned char *type, *name; int type_len, name_len, closer, opens; };

/* Whether the trimmed line [a, b) is an event line, and what it opens or closes. */
static int parse(const unsigned char *in, int a, int b, struct event *ev){
  int i=a;
  while(i<b&&(is_digit(in[i])||in[i]==':'||in[i]=='.'))i++;
  if(i==a||i+1>=b||in[i]!=' '||in[i+1]!='(')return 0;
  i+=2; while(i<b&&is_digit(in[i]))i++;
  if(i+1>=b||in[i]!=')'||in[i+1]!='|')return 0;
  i+=2; int e=i; while(i<b&&((in[i]>='A'&&in[i]<='Z')||in[i]=='_'||is_digit(in[i])))i++;
  if(i<=e||(i<b&&in[i]!='|'))return 0;
  ev->type=in+e; ev->type_len=i-e; ev->closer=-1; ev->opens=-1; ev->name=in+b; ev->name_len=0;
  unsigned c=in[e];
  for(int k=0;k<(int)N;k++){
    if((unsigned char)PAIRS[k][0][0]==c&&eq(PAIRS[k][0],in+e,ev->type_len))ev->closer=k;
    if((unsigned char)PAIRS[k][1][0]==c&&eq(PAIRS[k][1],in+e,ev->type_len))ev->opens=k; }
  if((ev->closer>=0||ev->opens>=0)&&i<b){ int p=b; while(p>i&&in[p-1]!='|')p--; ev->name=in+p; ev->name_len=b-p; }
  return 1;
}

/* The depth of a line, after ending the block it closes: the innermost one with the same name, else of the same kind. */
static int close_block(const struct event *ev, int depth){
  if(ev->closer<0)return depth;
  int same=-1;
  for(int k=depth-1;k>=0;k--){
    if(stack[k].pair!=ev->closer)continue;
    if(stack[k].len==ev->name_len&&!__builtin_memcmp(stack[k].name,ev->name,ev->name_len))return k;
    if(same<0)same=k; }
  return same>=0?same:depth;
}

static void open_block(const struct event *ev, int depth){
  stack[depth].pair=ev->opens; stack[depth].name=ev->name; stack[depth].len=ev->name_len;
}

/* Returns the output length, or -1 when there is nothing to change. `unindent` is 0 or 1. */
__attribute__((export_name("rewrite"))) int rewrite(const unsigned char *in, int n, unsigned char *out, int unindent){
  int pos=0, level=0, checked=0, depth=0, changed=0;
  for(int start=0;start<n;){
    int end=start; while(end<n && in[end]!='\n') end++;
    int a=start,b=end; while(a<b&&is_space(in[a]))a++; while(b>a&&is_space(in[b-1]))b--;
    struct event ev;
    if(a<b && parse(in,a,b,&ev)){
      depth=close_block(&ev,depth);
      level=depth<40?depth:40;
      /* Raw logs never start an event line with a space, so the first nested event tells */
      if(!checked&&level>0){checked=1; if((a>start)!=unindent)return -1;}
      if(ev.opens>=0&&depth<MAX_STACK)open_block(&ev,depth++);
    }
    int stop=end<n?end+1:end;
    int from=start;
    if(b>a && level>0){
      if(!unindent){ __builtin_memset(out+pos,' ',level); pos+=level; changed=1; }
      else { int k=0; while(k<level&&in[start+k]==' ')k++; if(k==level){from+=level; changed=1;} }
    }
    __builtin_memcpy(out+pos,in+from,stop-from); pos+=stop-from;
    start=stop;
  }
  return changed?pos:-1;
}

/* The next line feed or carriage return at or after `at`, or `n`. 16 bytes at a time. */
static int next_break(const unsigned char *in, int at, int n){
  const v128_t lf=wasm_i8x16_splat('\n'), cr=wasm_i8x16_splat('\r');
  for(;at+16<=n;at+=16){
    v128_t v=wasm_v128_load(in+at);
    int mask=wasm_i8x16_bitmask(wasm_v128_or(wasm_i8x16_eq(v,lf),wasm_i8x16_eq(v,cr)));
    if(mask)return at+__builtin_ctz(mask);
  }
  while(at<n&&in[at]!='\n'&&in[at]!='\r')at++;
  return at;
}

/* The lists of StackIndex, in the order apexLogWasm.ts reads them. */
enum { START, END, PARENT, SOQL, SOQL_END, DML, DEBUGS, ERRORS, USAGE, LIMITS, LISTS };
static int open_ids[MAX_STACK], running[MAX_STACK];

static int is_event(const struct event *ev, const char *type){ return eq(type,ev->type,ev->type_len); }

/*
 * Writes the length of every list to `out`, followed by the lists, each with room for `capacity` entries (the number of
 * lines). Returns -1 when the log nests or has pending queries beyond what fits, for JavaScript to take over.
 */
__attribute__((export_name("index"))) int stack_index(const unsigned char *in, int n, int *out, int capacity){
  int *count=out, *list[LISTS];
  for(int k=0;k<LISTS;k++){ count[k]=0; list[k]=out+LISTS+k*capacity; }
  int depth=0, pending=0, line=0;
  for(int start=0;start<n;){
    /* Only a line feed ends a line here; the editor also counts a carriage return on its own */
    int end=next_break(in,start,n), lone=0;
    while(end<n&&in[end]=='\r'){ if(end+1>=n||in[end+1]!='\n')lone++; end=next_break(in,end+1,n); }
    int a=start,b=end; while(a<b&&is_space(in[a]))a++; while(b>a&&is_space(in[b-1]))b--;
    struct event ev;
    if(a<b && parse(in,a,b,&ev)){
      int into=-1;
      if(is_event(&ev,"SOQL_EXECUTE_BEGIN")){
        if(pending>=MAX_STACK)return -1;
        running[pending++]=count[SOQL]; list[SOQL_END][count[SOQL_END]++]=-1; into=SOQL;
      } else if(is_event(&ev,"SOQL_EXECUTE_END")&&pending){ list[SOQL_END][running[--pending]]=line; }
      else if(is_event(&ev,"DML_BEGIN"))into=DML;
      else if(is_event(&ev,"USER_DEBUG"))into=DEBUGS;
      else if(is_event(&ev,"EXCEPTION_THROWN")||is_event(&ev,"FATAL_ERROR")||is_event(&ev,"FLOW_ELEMENT_ERROR")
              ||is_event(&ev,"VALIDATION_FAIL"))into=ERRORS;
      else if(is_event(&ev,"LIMIT_USAGE"))into=USAGE;
      else if(is_event(&ev,"LIMIT_USAGE_FOR_NS"))into=LIMITS;
      if(into>=0)list[into][count[into]++]=line;
      if(ev.closer>=0){
        int at=close_block(&ev,depth);
        /* Blocks above the closed one never logged their exit: they end on the line before */
        while(depth>at){ depth--; list[END][open_ids[depth]]=depth==at?line:line-1; }
      }
      if(ev.opens>=0){
        if(depth>=MAX_STACK)return -1;
        list[PARENT][count[PARENT]++]=depth?open_ids[depth-1]:-1;
        open_block(&ev,depth); open_ids[depth++]=count[START];
        list[START][count[START]++]=line; list[END][count[END]++]=-1;
      }
    }
    line+=1+lone;
    start=end<n?end+1:end;
  }
  while(depth)list[END][open_ids[--depth]]=line;
  return 0;
}
int memcmp(const void*x,const void*y,size_t n){const unsigned char*a=x,*b=y;for(;n;n--,a++,b++)if(*a!=*b)return *a-*b;return 0;}
void *memcpy(void*d,const void*s,size_t n){unsigned char*a=d;const unsigned char*b=s;while(n--)*a++=*b++;return d;}
void *memset(void*d,int c,size_t n){unsigned char*a=d;while(n--)*a++=c;return d;}
