// Fast helpers for tools/city.py: height maps, outlines and sky visibility.
#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#define MAX(a,b) ((a)>(b)?(a):(b))
#define MIN(a,b) ((a)<(b)?(a):(b))

// Highest surface over each cell.
void raster(const float *t, int n, float *H, int w, int h, float x0, float y0, float res) {
  for (int k = 0; k < n; k++, t += 9) {
    float ax=(t[0]-x0)/res-.5f, ay=(t[1]-y0)/res-.5f, bx=(t[3]-x0)/res-.5f, by=(t[4]-y0)/res-.5f, cx=(t[6]-x0)/res-.5f, cy=(t[7]-y0)/res-.5f;
    float d=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy); if (fabsf(d)<1e-5f) continue;
    int i0=MAX(0,(int)ceilf(fminf(ax,fminf(bx,cx)))), i1=MIN(w-1,(int)floorf(fmaxf(ax,fmaxf(bx,cx))));
    int j0=MAX(0,(int)ceilf(fminf(ay,fminf(by,cy)))), j1=MIN(h-1,(int)floorf(fmaxf(ay,fmaxf(by,cy))));
    for (int j=j0;j<=j1;j++) for (int i=i0;i<=i1;i++) {
      float u=((by-cy)*(i-cx)+(cx-bx)*(j-cy))/d, v=((cy-ay)*(i-cx)+(ax-cx)*(j-cy))/d, q=1-u-v;
      if (u<-1e-4f||v<-1e-4f||q<-1e-4f) continue;
      float z=u*t[2]+v*t[5]+q*t[8]; if (z>H[j*w+i]) H[j*w+i]=z;
    }
  }
}

// Drop blobs and fill holes smaller than `min` cells. m is 0/1.
void clean(uint8_t *m, int w, int h, int min) {
  int *st=malloc(sizeof(int)*w*h); uint8_t *seen=calloc(w*h,1); 
  for (int s=0;s<w*h;s++) { if (seen[s]) continue; uint8_t v=m[s]; int n=0,top=0; st[top++]=s; seen[s]=1; int edge=0;
    while (n<top) { int p=st[n++],x=p%w,y=p/w; if(x==0||y==0||x==w-1||y==h-1) edge=1;
      if(x>0&&!seen[p-1]&&m[p-1]==v){seen[p-1]=1;st[top++]=p-1;} if(x<w-1&&!seen[p+1]&&m[p+1]==v){seen[p+1]=1;st[top++]=p+1;}
      if(y>0&&!seen[p-w]&&m[p-w]==v){seen[p-w]=1;st[top++]=p-w;} if(y<h-1&&!seen[p+w]&&m[p+w]==v){seen[p+w]=1;st[top++]=p+w;} }
    if (n<min && !(v==0&&edge)) for(int k=0;k<n;k++) m[st[k]]=!v; }
  free(st); free(seen);
}

// Trace cell-edge outlines. Solid is kept on the left, so outer rings are
// counter-clockwise and holes clockwise. Returns the number of rings.
int trace(const uint8_t *m, int w, int h, int32_t *pts, int maxp, int32_t *len, int maxr) {
  #define M(x,y) ((x)>=0&&(y)>=0&&(x)<w&&(y)<h&&m[(y)*w+(x)])
  int W=w+1; uint8_t *used=calloc(W*(h+1),1); int np=0,nr=0;  // bit d: edge leaving vertex in direction d used
  static const int dx[4]={1,0,-1,0}, dy[4]={0,1,0,-1};
  // edge from vertex (x,y) in direction d has solid on its left
  #define LEFT(x,y,d) ((d)==0?M(x,y):(d)==1?M((x)-1,y):(d)==2?M((x)-1,(y)-1):M(x,(y)-1))
  #define RIGHT(x,y,d) ((d)==0?M(x,(y)-1):(d)==1?M(x,y):(d)==2?M((x)-1,y):M((x)-1,(y)-1))
  for (int y=0;y<=h;y++) for (int x=0;x<=w;x++) for (int d=0;d<4;d++) {
    if (used[y*W+x]>>d&1 || !LEFT(x,y,d) || RIGHT(x,y,d)) continue;
    int cx=x,cy=y,cd=d,n=0;
    do { used[cy*W+cx]|=1<<cd; if(np+n<maxp){pts[2*(np+n)]=cx;pts[2*(np+n)+1]=cy;} n++; cx+=dx[cd]; cy+=dy[cd];
      int r=(cd+3)&3,l=(cd+1)&3; // prefer the turn that keeps diagonal cells apart
      if (LEFT(cx,cy,l)&&!RIGHT(cx,cy,l)) cd=l; else if (LEFT(cx,cy,cd)&&!RIGHT(cx,cy,cd)) {} else cd=r;
    } while (!(cx==x&&cy==y&&cd==d) && n<maxp);
    if (np+n>=maxp||nr>=maxr) { free(used); return -1; }
    len[nr++]=n; np+=n;
  }
  free(used); return nr;
}

// Share of the sky seen from points in a grid above the height map.
void sky(const float *H, int w, int h, float res, int step, const float *zs, int nz, uint8_t *out, int dirs, float reach) {
  int gw=w/step, gh=h/step;
  for (int gy=0;gy<gh;gy++) for (int gx=0;gx<gw;gx++) {
    float px=(gx+.5f)*step, py=(gy+.5f)*step; float sum[64]={0};
    for (int a=0;a<dirs;a++) { float t=(a+.5f)*6.2831853f/dirs, cx=cosf(t), sy=sinf(t); float best[64]; for(int k=0;k<nz;k++) best[k]=0;
      float d=step*.75f; while (d*res<reach) { int x=(int)(px+cx*d), y=(int)(py+sy*d); if(x<0||y<0||x>=w||y>=h) break; float z=H[y*w+x];
        for(int k=0;k<nz;k++){ float s=(z-zs[k])/(d*res); if(s>best[k]) best[k]=s; } d*=1.12f; d+=.6f; }
      for(int k=0;k<nz;k++){ float s=best[k]; sum[k]+=1.f-s*s/(1+s*s); } }
    for(int k=0;k<nz;k++) out[(k*gh+gy)*gw+gx]=(uint8_t)(255*sum[k]/dirs+.5f);
  }
}
