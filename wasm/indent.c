/*
 * Apex log indent / unindent for wasm32, the same algorithm as src/services/apexLogFormatter.ts (keep them in step;
 * apexLogWasm.test.ts compares them). No libc: input and output live in linear memory.
 * Build with scripts/dev/build-wasm.sh, which writes wasm/apexlog.wasm.
 */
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
/* Returns the output length, or -1 when there is nothing to change. `unindent` is 0 or 1. */
__attribute__((export_name("rewrite"))) int rewrite(const unsigned char *in, int n, unsigned char *out, int unindent){
  int pos=0, level=0, checked=0, depth=0, changed=0;
  for(int start=0;start<n;){
    int end=start; while(end<n && in[end]!='\n') end++;
    int a=start,b=end; while(a<b&&is_space(in[a]))a++; while(b>a&&is_space(in[b-1]))b--;
    int i=a;
    if(i<b && is_digit(in[i])){
      while(i<b&&(is_digit(in[i])||in[i]==':'||in[i]=='.'))i++;
      if(i+1<b&&in[i]==' '&&in[i+1]=='('){ i+=2; while(i<b&&is_digit(in[i]))i++;
        if(i+1<b&&in[i]==')'&&in[i+1]=='|'){ i+=2; int e=i; while(i<b&&((in[i]>='A'&&in[i]<='Z')||in[i]=='_'||is_digit(in[i])))i++;
          if(i>e&&(i==b||in[i]=='|')){
            int len=i-e, closer=-1, opens=-1; unsigned c=in[e];
            for(int k=0;k<(int)N;k++){ if((unsigned char)PAIRS[k][0][0]==c&&eq(PAIRS[k][0],in+e,len))closer=k; if((unsigned char)PAIRS[k][1][0]==c&&eq(PAIRS[k][1],in+e,len))opens=k; }
            const unsigned char *name=in+b; int nlen=0;
            if((closer>=0||opens>=0)&&i<b){ int p=b; while(p>i&&in[p-1]!='|')p--; name=in+p; nlen=b-p; }
            if(closer>=0){ int same=-1,found=-1;
              for(int k=depth-1;k>=0;k--){ if(stack[k].pair!=closer)continue;
                if(stack[k].len==nlen&&!__builtin_memcmp(stack[k].name,name,nlen)){found=k;break;} if(same<0)same=k; }
              int idx=found>=0?found:same; if(idx>=0)depth=idx; }
            level=depth<40?depth:40;
            /* Raw logs never start an event line with a space, so the first nested event tells */
            if(!checked&&level>0){checked=1; if((a>start)!=unindent)return -1;}
            if(opens>=0&&depth<MAX_STACK){stack[depth].pair=opens;stack[depth].name=name;stack[depth].len=nlen;depth++;}
          }}}}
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
int memcmp(const void*x,const void*y,size_t n){const unsigned char*a=x,*b=y;for(;n;n--,a++,b++)if(*a!=*b)return *a-*b;return 0;}
void *memcpy(void*d,const void*s,size_t n){unsigned char*a=d;const unsigned char*b=s;while(n--)*a++=*b++;return d;}
void *memset(void*d,int c,size_t n){unsigned char*a=d;while(n--)*a++=c;return d;}
