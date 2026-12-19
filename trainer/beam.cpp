// Lexicon-constrained CTC prefix beam with separate blank and repeat mass.
// Counts and smoothing follow neural/decode.js, with complete sentence context.
#include <cstdint>
#include <vector>
#include <string>
#include <unordered_map>
#include <cmath>
#include <algorithm>
#include <cstring>
using namespace std;

struct Node {
    int word=0;
    double mass=0;
    int child[28]={};
    double logp[28]={};
};
static vector<Node> trie(1);
static vector<double> countw;
static vector<int> proper;
static unordered_map<uint64_t,double> counts;
static uint64_t key(int a,int b){return (uint64_t(a)<<16)+b;}
static uint64_t tri(int a,int b,int c){return (key(a,b)<<16)+c;}
static double freq(uint64_t k){
    auto i=counts.find(k);
    return i==counts.end()?0:i->second;
}
extern "C" void initlm(int n,int pairs,int triples,const char* data){
    trie.clear();trie.resize(1);counts.clear();countw.resize(n);proper.resize(n);
    for(int i=0;i<n;++i){
        int node=0;
        while(*data!=' '){
            int c=*data++-'a'+2;
            if(!trie[node].child[c]){
                trie[node].child[c]=int(trie.size());
                trie.emplace_back();
            }
            node=trie[node].child[c];
        }
        ++data; double f=0;
        while(*data!=' ')f=f*10+(*data++-'0');
        ++data;proper[i]=*data-'0';data+=2;
        countw[i]=f;
        if(i)trie[node].word=i;
    }
    for(int i=int(trie.size())-1;i>=0;--i){
        auto &q=trie[i];
        if(q.word) q.mass=countw[q.word];
        for(auto j:q.child)if(j)q.mass+=trie[j].mass;
        for(int c=2;c<28;++c)if(q.child[c])
            q.logp[c]=log(trie[q.child[c]].mass/q.mass);
    }
    counts.reserve(pairs+triples);
    auto read=[&](){uint16_t v;memcpy(&v,data,2);data+=2;return int(v);};
    for(int i=0;i<pairs;++i){
        int a=read(),b=read(),v=read();
        counts[key(a,b)]=exp(v/2048.);
    }
    for(int i=0;i<triples;++i){
        int c=read(),b=read(),a=read(),v=read();
        // Keep trigrams beginning in sentence-start distinct from pairs.
        counts[tri(a+1,b,c)]=exp(v/2048.);
    }
}
struct State {
    int node=0,prev=0,before=-1,last=0;
    uint64_t hash=1;
    double blank=1,letter=0;
    int parent=0,added=0;
    double when=0; // posterior mean frame of the previous CTC label onset
    double sum() const{return blank+letter;}
};
static double closeword(const State &s){
    auto& q=trie[s.node];
    int w=q.word;
    double uni=countw[w]/trie[0].mass;
    double pair=freq(key(s.prev,w));
    double p=.07*uni+(pair+25*uni)/(countw[s.prev]+25);
    if(pair && s.before>=0)
        p+=.65*freq(tri(s.before+1,s.prev,w))/(60+freq(key(s.before,s.prev)));
    return log(p*trie[0].mass/q.mass)-1.5*proper[w];
}
// Broad timing prior from training press gap quantiles (30 fps). Long
// pauses saturate. No press events are consumed at inference.
static double gapcost(int a,int b,double dt) {
    // Character indices are blank, space, then a-z.
    static const int finger[]={0,0,4,1,2,2,2,1,1,6,7,6,7,8,6,6,8,9,4,1,3,1,6,1,3,3,6,4};
    double mu,sd;
    if(!a){mu=8;sd=3;}
    else if(b==1){mu=4;sd=1.95;}
    else if(a==1){mu=8;sd=3;}
    else if(a==b){mu=5.5;sd=1.85;}
    else if(finger[a]==finger[b]){mu=7;sd=2.15;}
    else if(finger[a]/5!=finger[b]/5){mu=4.3;sd=2.1;}
    else {mu=6;sd=2.25;}
    double z=(dt-mu)/sd;
    return std::min(z>0?3.5:6.,.5*z*z);
}
// Desk parameters from neural/decode.js. Only the winning text is
// needed for validation and comparison with the page.
extern "C" void read_desk(int T, const float* p, char* result) {
    constexpr int width = 128;
    vector<State> active(1),next;
    vector<string> text(1),out;
    unordered_map<uint64_t,int> positions;
    next.reserve(width*15);positions.reserve(width*15);
    double total=0;
    for(int t=0;t<T;++t,p+=28){
        double odds[28];
        int cs[28],k=0;
        for(int c=1;c<28;++c){
            odds[c]=p[c]/p[0];
            if(odds[c]>.00003)cs[k++]=c;
        }
        positions.clear();next.clear();
        auto add=[&](State s){
            auto a=positions.emplace(s.hash,int(next.size()));
            if(a.second) next.push_back(s);
            else {auto& old=next[a.first->second];
                if(old.sum()+s.sum()>0)
                    old.when=(old.when*old.sum()+s.when*s.sum())/(old.sum()+s.sum());
                old.blank+=s.blank;old.letter+=s.letter;}
        };
        double high=1;
        for(int i=0;i<int(active.size());++i){
            const auto &s=active[i];
            auto& node=trie[s.node];
            State hold=s;
            hold.parent=i;hold.added=0;
            hold.blank=s.sum();hold.letter=s.last?s.letter*odds[s.last]:0;
            add(hold);
            for(int j=0;j<k;++j){
                int c=cs[j];
                if(c==1?!node.word:!node.child[c])continue;
                double prob=(c==s.last?s.blank:s.sum())*odds[c];
                if(prob<high*1e-8)continue;
                State z=s;
                z.node=node.child[c];
                z.parent=i;z.added=z.last=c;
                z.hash=(s.hash*1099511628211ULL)^uint64_t(c);
                double l=node.logp[c];
                if(c==1){
                    l=closeword(s);
                    z.before=s.prev;z.prev=node.word;
                }
                z.when=t;
                const double cost=.65*gapcost(s.last,c,t-s.when);
                z.letter=prob*exp((c==1?-.5:3.125)+l-cost);
                z.blank=0;
                high=max(high,z.letter);
                if(z.letter>high*1e-7)add(z);
            }
        }
        auto byscore=[](auto &a,auto &b){return a.sum()>b.sum();};
        if(int(next.size())>width){
            nth_element(next.begin(),next.begin()+width,next.end(),byscore);
            next.resize(width);
        }
        double norm=max_element(next.begin(),next.end(),[&](auto &a,auto &b){return byscore(b,a);})->sum();
        total+=log(norm);
        out.clear();
        for(auto& s:next){
            out.push_back(text[s.parent]);
            if(s.added)out.back().push_back(s.added==1?' ':char('a'+s.added-2));
            s.blank/=norm;s.letter/=norm;
        }
        active.swap(next);text.swap(out);
    }
    pair<double, string> best = {-INFINITY, ""};
    for (int i = 0; i < int(active.size()); ++i) {
        auto& s = active[i];
        double v = log(s.sum()) + total;
        if (s.node && trie[s.node].word) v += closeword(s);
        else if (s.node) v -= 12;
        else if (!text[i].empty()) text[i].pop_back();
        if (!text[i].empty()) best = max(best, make_pair(v, text[i]));
    }
    // At most one new character per frame. The caller allocates T+1 bytes.
    memcpy(result, best.second.c_str(), best.second.size()+1);
}
