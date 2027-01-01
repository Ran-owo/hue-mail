package io.localmail.huemail;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.graphics.*;
import android.view.View;
import android.view.ViewGroup;
import android.view.animation.LinearInterpolator;

/** 沿用桌面 intro.css 的 100 × 100 图标坐标和关键帧。 */
final class MailIntro extends View {
  private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
  private final RectF bounds = new RectF(0, 0, 100, 100);
  private final Path left = new Path(), right = new Path(), flap = new Path();
  private final Camera camera = new Camera();
  private final Matrix matrix = new Matrix();
  private final Bitmap icon;
  private final boolean night;
  private final ValueAnimator flight = ValueAnimator.ofFloat(0, 2250);
  private final Shader glow = new RadialGradient(50, 50, 74, 0x592ddfff, 0x00368bff, Shader.TileMode.CLAMP);
  private final Shader shine = new LinearGradient(-18, 0, 18, 15,
      new int[]{0x00ffffff, 0xbbe4ffff, 0x00ffffff}, null, Shader.TileMode.CLAMP);
  private final PorterDuffXfermode atop = new PorterDuffXfermode(PorterDuff.Mode.SRC_ATOP);
  private final Typeface font = Typeface.create("sans-serif-medium", Typeface.BOLD);
  private float time;

  MailIntro(MailActivity app) {
    super(app);
    night = app.dark;
    BitmapFactory.Options opts = new BitmapFactory.Options();
    opts.inSampleSize = 2;
    icon = BitmapFactory.decodeResource(getResources(), R.drawable.hue_mark, opts);
    left.addRoundRect(7, 16, 34.5f, 84, 8, 8, Path.Direction.CW);
    right.addRoundRect(65.5f, 16, 93, 84, 8, 8, Path.Direction.CW);
    flap.moveTo(8, 32);
    flap.cubicTo(26, 40, 74, 40, 92, 32);
    flap.lineTo(90, 36);
    flap.lineTo(54, 60);
    flap.quadTo(50, 64, 46, 60);
    flap.lineTo(10, 36);
    flap.close();
    setContentDescription("Hue Mail，轻触跳过启动动画");
    setOnClickListener(v -> flight.end());
    setElevation(app.d(20));
    flight.setDuration(2250);
    flight.setInterpolator(new LinearInterpolator());
    flight.addUpdateListener(a -> {
      float ms = (float) a.getAnimatedValue();
      time = Math.min(100, ms / 19.8f);
      setAlpha(1 - ease(ms, 1980, 2250));
      invalidate();
    });
    flight.addListener(new AnimatorListenerAdapter() {
      public void onAnimationEnd(Animator animation) {
        if (getParent() instanceof ViewGroup) ((ViewGroup) getParent()).removeView(MailIntro.this);
      }
    });
  }

  @Override protected void onAttachedToWindow() {
    super.onAttachedToWindow();
    flight.start();
  }

  @Override protected void onDetachedFromWindow() {
    flight.removeAllListeners();
    flight.cancel();
    super.onDetachedFromWindow();
  }

  static float ease(float value, float from, float to) {
    float x = Math.max(0, Math.min(1, (value - from) / (to - from)));
    return x * x * (3 - 2 * x);
  }

  private void piece(Canvas c, Path clip, float x, float y, float tilt, float turn,
                     float scale, float pivot, float opacity) {
    if (opacity <= 0) return;
    c.save();
    c.translate(pivot + x, (clip == flap ? 36 : 50) + y);
    c.rotate(tilt);
    camera.save();
    if (clip == flap) camera.rotateX(turn); else camera.rotateY(turn);
    camera.getMatrix(matrix);
    camera.restore();
    c.concat(matrix);
    c.scale(scale, 1);
    c.translate(-pivot, clip == flap ? -36 : -50);
    c.clipPath(clip);
    paint.setAlpha(Math.round(255 * opacity));
    c.drawBitmap(icon, null, bounds, paint);
    c.restore();
  }

  private void wing(Canvas c, int side, float delay) {
    float a = ease(time, delay, 19 + delay), b = ease(time, 19 + delay, 41 + delay);
    float d = ease(time, 41 + delay, 53 + delay);
    piece(c, side < 0 ? left : right, side * (55 - 40*a - 16.6f*b + 1.6f*d),
        side * (-22 + 30*a - 8*b), -34 + 25*a + 9*b, -side * (84 - 47*a - 45*b + 8*d),
        1, 50 + 28*side, a * (1 - ease(time, 65, 69)));
  }

  private void blossom(Canvas c, float x, float y, float delay, float size, int petals) {
    float p = ease(time, delay, 110 + delay);
    c.save();
    c.translate(x + 50*p - 20, y + 50*p - 22);
    c.rotate(-42 + 207*p);
    c.scale(size, size);
    paint.setColor(0xffff9fc4);
    paint.setAlpha((int)(195 * ease(p, 0, .22f) * (1 - ease(p, .65f, 1))));
    for (int i=0; i<petals; i++) {
      c.drawOval(-1.8f, -6, 1.8f, 0, paint);
      c.rotate(72);
    }
    c.restore();
  }

  @Override protected void onSizeChanged(int w, int h, int oldW, int oldH) {
    if (w>0 && h>0) setBackground(new android.graphics.drawable.GradientDrawable(
        android.graphics.drawable.GradientDrawable.Orientation.TL_BR, night
        ? new int[]{0xff162f58,0xff0b1425,0xff271c39}
        : new int[]{0xffd6f5ff,0xfff5faff,0xffe1deff}));
  }

  @Override protected void onDraw(Canvas c) {
    float size = Math.min(getWidth() * .48f, Math.min(getHeight() * .44f, 192*getResources().getDisplayMetrics().density));
    c.translate(getWidth()*.5f, getHeight()*.5f);
    c.scale(size/100, size/100);
    blossom(c,-78,-56,0,1.2f,5);
    blossom(c,63,4,8,.9f,5);
    blossom(c,46,-39,4,.85f,1);
    blossom(c,-77,3,14,1,1);
    blossom(c,13,-70,12,.85f,1);
    float t = time, down = ease(t,47,61), up = ease(t,61,78), settle = ease(t,78,100);
    float zoom = .95f - .03f*down + .105f*up - .025f*settle;
    c.save();
    c.translate(0, down - 12*up + 1.5f*settle);
    c.scale(zoom,zoom);
    c.translate(-50,-50);
    paint.setShader(glow);
    paint.setAlpha((int)(255*ease(t,40,66)*(1-.72f*ease(t,66,100))));
    c.drawCircle(50,50,74,paint);
    paint.setShader(null);
    wing(c,-1,0);
    wing(c,1,5);
    float a= ease(t,24,35), b=ease(t,35,52), d=ease(t,52,62);
    piece(c,flap,0,-27+14*a+14.8f*b-1.8f*d,0,-84+22*a+80*b-18*d,
        .08f+.67f*a+.25f*b,50,a*(1-ease(t,65,69)));
    if (t>48) {
      boolean polish = t>63 && t<94;
      if (polish) c.saveLayer(bounds,null);
      paint.setAlpha((int)(255*ease(t,48,57)));
      c.drawBitmap(icon,null,bounds,paint);
      if (polish) {
        matrix.setTranslate(-55+210*ease(t,63,94),50);
        shine.setLocalMatrix(matrix);
        paint.setShader(shine);
        paint.setXfermode(atop);
        c.drawRect(bounds,paint);
        paint.setXfermode(null);
        paint.setShader(null);
        c.restore();
      }
    }
    c.restore();
    float word=ease(t,60,87);
    paint.setColor(night?0xffedf5ff:0xff13264a);
    paint.setAlpha((int)(255*word));
    paint.setTypeface(font);
    paint.setTextAlign(Paint.Align.CENTER);
    paint.setTextSize(16+word);
    c.drawText("Hue Mail",0,60-6*word,paint);
  }
}
