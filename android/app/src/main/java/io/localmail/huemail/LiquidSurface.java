package io.localmail.huemail;

import android.graphics.*;
import android.view.ViewGroup;

/** A frosted tray, a clear inset lens and a travelling highlight. No bitmap allocation in draw(). */
final class LiquidSurface {
  private final Glass glass;
  private final float dp;
  private final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG|Paint.DITHER_FLAG|Paint.FILTER_BITMAP_FLAG);
  private final RectF track=new RectF(),lens=new RectF(),sample=new RectF(),inset=new RectF();
  private final Path clip=new Path();
  private final Matrix matrix=new Matrix();
  private final int[] pos=new int[2];
  private final Shader gleam = new RadialGradient(0,0,1,
      new int[]{0xffffffff,0x83ebffff,0x00badeff},new float[]{0,.38f,1},Shader.TileMode.CLAMP);
  private final Shader tint = new RadialGradient(0,0,1,0xff61baff,0x003475ff,Shader.TileMode.CLAMP);
  private final Shader[] base={vertical(0xaaffffff,0x77f6fbff,0x90eaf4ff,0xc7ffffff),
      vertical(0xd2293b61,0xc00f203b,0xb7101c38,0xdd233155)};
  private final Shader[] fill={vertical(0xdfffffff,0xa5f0f8ff,0xb5c8e4ff,0xe5f5ffff),
      vertical(0xce436cab,0xc623497f,0xd0173c73,0xcf4071b0)};
  private final Shader edge=new LinearGradient(0,0,1,0,new int[]{0xcff7fdff,0x63ddf2ff,
      0xeeffffff,0x37d6eaff,0xafffffff,0xf0ffffff},null,Shader.TileMode.CLAMP);
  private final Shader bevel=vertical(0xffffffff,0x22ffffff,0x1484b6f6,0x86f6fdff);
  private final Shader foot=vertical(0x0036579f,0x0b36579f,0x2033579d,0x00ffffff);

  LiquidSurface(Glass g){glass=g;dp=g.dp;}

  private static Shader vertical(int... colors){
    return new LinearGradient(0,0,0,1,colors,null,Shader.TileMode.CLAMP);
  }
  private void color(int c){
    paint.setShader(null);
    paint.setStyle(Paint.Style.FILL);
    paint.setColor(c);
  }
  private void layer(RectF r,Shader shader,int alpha,float width){
    matrix.setScale(r.width(),r.height());
    matrix.postTranslate(r.left,r.top);
    shader.setLocalMatrix(matrix);
    paint.setStyle(width>0?Paint.Style.STROKE:Paint.Style.FILL);
    paint.setStrokeWidth(width*dp);
    paint.setShader(shader);
    paint.setColor(0xffffffff);
    paint.setAlpha(alpha);
    float radius=r.height()*.5f;
    // Fill the full clipped interior. Strokes follow the oval ends of the capsule.
    if(width>0)capsule(r,radius);
    else canvas.drawRect(r,paint);
  }
  private Canvas canvas;
  private void capsule(RectF r,float radius){canvas.drawRoundRect(r,radius,radius,paint);}
  private void glow(Shader shader,float x,float y,float rx,float ry,int alpha){
    if(alpha<=0)return;
    matrix.setScale(rx,ry);
    matrix.postTranslate(x,y);
    shader.setLocalMatrix(matrix);
    paint.setShader(shader);paint.setStyle(Paint.Style.FILL);
    paint.setColor(0xffffffff);paint.setAlpha(Math.min(255,alpha));
    canvas.drawRect(x-rx,y-ry,x+rx,y+ry,paint);
  }
  private int mask(RectF r){
    int saved=canvas.save();
    clip.rewind();clip.addRoundRect(r,r.height()/2,r.height()/2,Path.Direction.CW);
    canvas.clipPath(clip);
    return saved;
  }

  void draw(Canvas c,ViewGroup view,float slot,float velocity,float compression,float amount,float x,float y){
    canvas=c;
    int theme=glass.night?1:0;
    boolean night=glass.night;
    float w=view.getWidth(),h=view.getHeight(),pad=view.getPaddingLeft();
    float pitch=(w-2*pad)/view.getChildCount(), strength=Math.max(0,Math.min(1,compression));
    float speed=Math.min(1, Math.abs(velocity)/10);
    float insetX=.9f*dp;
    track.set(insetX,dp,w-insetX,h-dp);
    view.getLocationInWindow(pos);
    int outer=mask(track);
    color(0xffffffff);
    glass.refract(c,paint,sample,pos,track,1.075f,0,dp*2,false);
    layer(track,base[theme],255,0);
    glow(gleam,w*.28f,0,w*.45f,h*.48f,night?28:88);
    glow(tint,w*.84f,h,w*.43f,h*.9f,night?19:44);
    layer(track,foot,night?80:125,0);
    glow(gleam,x,y,86*dp,h,(int)(strength*(night?32:74)));
    c.restoreToCount(outer);
    layer(track,edge,night?85:202,1.15f);
    layer(track,bevel,night?66:180,.9f);

    if(amount>.002f){
      float reveal=Math.min(1,amount);
      float half=pitch*(.488f+.088f*speed+.018f*compression);
      float cx=pad+pitch*(.5f+slot);
      float cy=h*.5f+dp*compression*.75f;
      float ry=(h*.5f-5*dp)*(1-.055f*compression-.059f*speed)*(.86f+.14f*reveal);
      float lo=Math.max(3.25f*dp,cx-half),hi=Math.min(w-3.25f*dp,cx+half);
      // Limit compression at the edges while still letting the lens rebound.
      if(hi-lo<pitch*.925f){
        if(cx<w/2)hi=lo+pitch*.925f;else lo=hi-pitch*.925f;
      }
      lens.set(lo,cy-ry,hi,cy+ry);
      int group=reveal<.999f?c.saveLayerAlpha(track,Math.round(reveal*255)):-1;
      inset.set(lens);inset.offset(0,dp*1.45f);inset.inset(-.6f*dp,-.3f*dp);
      color(night?0x41020b22:0x24154981);capsule(inset,inset.height()/2);
      int inner=mask(lens);
      color(0xffffffff);
      float sweep=(x-lens.centerX())*strength;
      glass.refract(c,paint,sample,pos,lens,1.34f+speed*.16f+strength*.18f,
          sweep*.16f-velocity*dp*.82f,dp*(5-6*strength),true);
      layer(lens,fill[theme],245,0);
      float hot=lens.centerX()+sweep*.65f-velocity*dp*.7f;
      glow(tint,lens.right-dp*12,lens.bottom,lens.width()*.64f,ry*2,night?62:77);
      glow(gleam,hot,lens.top+dp*1.4f,lens.width()*.54f,ry*.8f,night?84:204);
      glow(gleam,lens.left+ry,lens.bottom,ry*1.8f,ry*.58f,night?72:187);
      glow(gleam,x,y,dp*48,dp*34,(int)(strength*(night?56:136)));
      inset.set(lens);inset.inset(1.55f*dp,1.55f*dp);
      layer(inset,bevel,night?81:137,1.55f);
      c.restoreToCount(inner);
      layer(lens,edge,night?145:247,1.16f);
      layer(lens,bevel,night?115:246,.92f);
      if(group>=0)c.restoreToCount(group);
    }
    canvas=null;
  }
}
