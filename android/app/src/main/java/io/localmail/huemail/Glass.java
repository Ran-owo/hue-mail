package io.localmail.huemail;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.*;
import android.graphics.drawable.Drawable;
import android.os.SystemClock;
import android.view.*;
import android.widget.*;
import java.util.*;

/**
 * One shared moving panorama and a prefiltered texture for translucent controls. Does not copy the
 * display, account fields, or mail content.
 */
final class Glass extends FrameLayout {
  static final int PANEL = 0, LIGHT = 1, BLUE = 2, PAPER = 3, CHIP = 4, LIST = 5;
  final float dp;
  private final Paint art =
      new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG | Paint.DITHER_FLAG);
  private Bitmap scene, blur;
  boolean night;
  private ColorMatrixColorFilter filter;

  void setNight(boolean on) {
    night = on;
    filter =
        on
            ? new ColorMatrixColorFilter(
                new float[] {
                  .23f, 0, 0, 0, -22, 0, .34f, 0, 0, -33, -.115f, 0, .55f, 0, -14, 0, 0, 0, 1, 0
                })
            : null;
    art.setColorFilter(filter);
    invalidate();
  }

  private final RectF frame = new RectF();
  private final int[] origin = new int[2];
  private final Set<Lens> lenses = Collections.newSetFromMap(new WeakHashMap<Lens, Boolean>());
  private float phase, x, y, tx, ty, contact;
  private long previousFrame;
  LiquidDock dock;

  // Each layer samples only the procedural panorama. Never capture a mail row or a password.
  void refract(Canvas canvas, Paint paint, RectF sample, int[] pos, RectF box, float zoom,
               float dx, float dy, boolean sharp) {
    Bitmap texture = sharp ? scene : blur;
    if (texture == null || frame.isEmpty()) return;
    sample.set(frame);
    sample.offset(origin[0] - pos[0],origin[1] - pos[1]);
    float cx=box.centerX(),cy=box.centerY();
    sample.set(cx+(sample.left-cx)*zoom,cy+(sample.top-cy)*zoom,
        cx+(sample.right-cx)*zoom,cy+(sample.bottom-cy)*zoom);
    sample.offset(dx,dy);
    paint.setColorFilter(filter);
    canvas.drawBitmap(texture,null,sample,paint);
    paint.setColorFilter(null);
  }

  boolean motion = true, reading = false;

  Glass(Context c) {
    super(c);
    dp = getResources().getDisplayMetrics().density;
    setWillNotDraw(false);
  }

  void coat(View v, float radius, int kind) {
    Lens l = new Lens(v, radius * dp, kind);
    v.setBackground(l);
    if (kind != LIGHT) lenses.add(l);
    if (kind == PANEL || kind == BLUE || kind == PAPER || kind == LIST) {
      v.setElevation(dp * (kind == BLUE ? 4f : 7f));
      if (android.os.Build.VERSION.SDK_INT >= 28) {
        v.setOutlineAmbientShadowColor(0xff3153a6);
        v.setOutlineSpotShadowColor(0xff2a4588);
      }
    }
  }

  private static void spot(Canvas c, Paint p, float x, float y, float radius, int color) {
    p.setShader(new RadialGradient(x, y, radius, color, color & 0xffffff, Shader.TileMode.CLAMP));
    c.drawCircle(x, y, radius, p);
  }

  static LinearGradient g(float x, float y, float a, float b, int... colors) {
    return new LinearGradient(x, y, a, b, colors, null, Shader.TileMode.CLAMP);
  }

  private static Bitmap frost(Bitmap src) {
    int w = 112, h = 208;
    Bitmap b = Bitmap.createScaledBitmap(src, w, h, true);
    int[] in = new int[w * h], out = new int[w * h];
    b.getPixels(in, 0, w, 0, 0, w, h);
    for (int pass = 0; pass < 6; pass++) {
      boolean horiz = (pass % 2) == 0;
      for (int i = 0; i < h; i++)
        for (int j = 0; j < w; j++) {
          int red = 0, green = 0, blue = 0;
          for (int s = -4; s <= 4; s++) {
            int c =
                in[
                    horiz
                        ? (i * w + Math.max(0, Math.min(w - 1, j + s)))
                        : (j + w * Math.max(0, Math.min(h - 1, i + s)))];
            red += (c >> 16) & 255;
            green += (c >> 8) & 255;
            blue += c & 255;
          }
          out[i * w + j] = Color.rgb(red / 9, green / 9, blue / 9);
        }
      int[] t = in;
      in = out;
      out = t;
    }
    b.setPixels(in, 0, w, 0, 0, w, h);
    return b;
  }

  private void generate() {
    scene = Bitmap.createBitmap(720, 1350, Bitmap.Config.ARGB_8888);
    Canvas c = new Canvas(scene);
    Paint p = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.DITHER_FLAG);
    p.setShader(g(0, 0, 500, 1350, 0xff9cd4ff, 0xffe3f3ff, 0xffc4c2ff, 0xffa8c9ff));
    c.drawPaint(p);
    spot(c, p, 120, 370, 430, 0xff91fff3);
    spot(c, p, 690, 150, 445, 0xff8699ff);
    spot(c, p, 90, 1110, 430, 0xfffcceef);
    spot(c, p, 380, 510, 400, 0xfff8faff);
    Path w = new Path();
    w.moveTo(-50, 430);
    w.cubicTo(230, 470, 506, 401, 755, 40);
    w.lineTo(760, 370);
    w.cubicTo(596, 770, 65, 690, -50, 640);
    w.close();
    p.setShader(g(310, 346, 412, 612, 0x66ffffff, 0xc4b7e2ff, 0xaa6fb4ff, 0x773868ee));
    c.drawPath(w, p);
    p.setStyle(Paint.Style.STROKE);
    p.setStrokeWidth(2.6f);
    p.setShader(g(0, 400, 690, 250, 0x33ffffff, 0xfff9ffff, 0x00ffffff));
    c.drawPath(w, p);
    p.setStyle(Paint.Style.FILL);
    w.reset();
    w.moveTo(-50, 495);
    w.cubicTo(265, 755, 315, 263, 800, 370);
    w.lineTo(800, 1330);
    w.lineTo(-50, 1360);
    w.close();
    p.setShader(g(77, 435, 277, 901, 0x76ffffff, 0x8a9ce2ff, 0x784578ff, 0x00ffdeff));
    c.drawPath(w, p);
    spot(c, p, 605, 744, 360, 0xff7194ff);
    spot(c, p, 260, 738, 330, 0xaaba99ff);
    w.reset();
    w.moveTo(-30, 825);
    w.cubicTo(245, 512, 437, 1140, 790, 716);
    w.lineTo(810, 1400);
    w.lineTo(-30, 1400);
    w.close();
    p.setShader(g(128, 747, 68, 1180, 0xffd3eeff, 0xb0cae4ff, 0x80f5d7ff, 0x11ffd2e6));
    c.drawPath(w, p);
    p.setStyle(Paint.Style.STROKE);
    p.setStrokeWidth(3f);
    p.setShader(g(15, 661, 580, 862, 0x00ffffff, 0xccffffff, 0x22ffffff));
    c.drawPath(w, p);
    p.setStyle(Paint.Style.FILL);
    spot(c, p, 710, 1210, 432, 0xff6ad7ff);
    w.reset();
    w.moveTo(-18, 1304);
    w.cubicTo(233, 1012, 506, 1241, 778, 775);
    w.lineTo(780, 1400);
    w.lineTo(-18, 1400);
    w.close();
    p.setShader(g(351, 1015, 452, 1365, 0xe8ffffff, 0x889ff3ff, 0x4493a7fe));
    c.drawPath(w, p);
    blur = frost(scene);
  }

  private final Runnable tick =
      () -> {
        if (!motion || !isShown()) return;
        if (dock != null && dock.isShown()) dock.invalidate();
        for (Lens lens : lenses) {
          if (lens != null && lens.getCallback() != null && lens.view.isShown())
            lens.invalidateSelf();
        }
        invalidate();
      };

  @Override
  protected void onDetachedFromWindow() {
    removeCallbacks(tick);
    super.onDetachedFromWindow();
  }

  @Override
  protected void onDraw(Canvas c) {
    if (scene == null) generate();
    int w = getWidth(), h = getHeight();
    if (w == 0 || h == 0) return;
    getLocationInWindow(origin);
    boolean animate = motion && ValueAnimator.areAnimatorsEnabled();
    phase = animate ? (SystemClock.uptimeMillis() % 60000) / 60000f * 6.283185f : 0;
    long now = SystemClock.uptimeMillis();
    float ease = animate ? 1f - (float) Math.exp(-Math.min(72,now-previousFrame)/76f) : 1f;
    previousFrame = now;
    x += ((animate ? tx : 0) - x) * ease;
    y += ((animate ? ty : 0) - y) * ease;
    float l = w * (-.106f + .060f * (float) Math.sin(phase * 4) + x * .034f);
    float t = h * (-.085f + .044f * (float) Math.cos(phase * 3) + y * .025f);
    frame.set(l, t, l + w * 1.212f, t + h * 1.17f);
    c.drawBitmap(scene, null, frame, art);
    c.drawColor(night ? 0x69010b22 : 0x21effaff);
    if (animate && isShown()) {
      removeCallbacks(tick);
      postOnAnimationDelayed(tick, contact > 0 ? 0 : (reading ? 50 : 18));
    }
  }

  @Override
  public boolean dispatchTouchEvent(MotionEvent e) {
    if (e.getActionMasked() == MotionEvent.ACTION_UP
        || e.getActionMasked() == MotionEvent.ACTION_CANCEL) {
      tx = ty = contact = 0;
    } else {
      tx = (e.getX() / Math.max(1, getWidth()) - .5f) * 2f;
      ty = (e.getY() / Math.max(1, getHeight()) - .5f) * 2f;
      contact = 1;
    }
    invalidate();
    return super.dispatchTouchEvent(e);
  }

  // Bare icons and coloured swipe actions keep their original background.
  private static final int TOUCH = 6;
  Drawable pressLayer(View v) {
    if (v.getBackground() instanceof Lens) return v.getBackground();
    if (v.getForeground() == null) v.setForeground(new Lens(v, 17 * dp, TOUCH));
    return v.getForeground() instanceof Lens ? v.getForeground() : null;
  }

  private final Matrix lightMatrix = new Matrix();
  private final Shader pool = new RadialGradient(0, 0, 1, 0xff85ddff, 0x003877ff, Shader.TileMode.CLAMP);
  private final Shader glint = new RadialGradient(0, 0, 1, 0xffffffff, 0x00dcffff, Shader.TileMode.CLAMP);
  private final Shader bevel = g(0, 0, 0, 1, 0x89214a92, 0x0028498e, 0x0028498e, 0x94bcf6ff);

  private final class Lens extends Drawable {
    final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG | Paint.DITHER_FLAG);
    final RectF rect = new RectF(), sample = new RectF();
    final int[] pos = new int[2];
    final Path path = new Path();
    final View view;
    float hotX = -1, hotY = -1;

    @Override
    public void setHotspot(float x, float y) {
      hotX = x;
      hotY = y;
      invalidateSelf();
    }

    @Override
    protected boolean onLevelChange(int level) {
      invalidateSelf();
      return true;
    }

    final float r;
    final int kind;

    Lens(View v, float radius, int type) {
      view = v;
      r = radius;
      kind = type;
    }

    private void wash(Canvas c, Shader shader, float cx, float cy, float rx, float ry, float alpha) {
      lightMatrix.setScale(rx, ry);
      lightMatrix.postTranslate(cx, cy);
      shader.setLocalMatrix(lightMatrix);
      p.setShader(shader);
      p.setAlpha(Math.round(alpha));
      c.drawRoundRect(rect, r, r, p);
    }

    private void pressed(Canvas c, float w, float h) {
      float depth = getLevel() / 10000f;
      if (depth <= 0) return;
      float cx = hotX < 0 ? w / 2 : Math.min(w, hotX);
      float cy = hotY < 0 ? h / 2 : Math.min(h, hotY);
      float span = Math.min(w * .82f, h * 2.1f) * (.65f + .35f * depth);
      float intensity = depth * (kind == TOUCH ? .50f : kind == BLUE || night ? .74f : 1);
      p.setStyle(Paint.Style.FILL);
      wash(c, bevel, 0, 0, w, h, 86 * intensity);
      wash(c, pool, cx, cy, span, h * .95f, 116 * intensity);
      // Reflected light slides along the rim, above the fingertip.
      wash(c, glint, cx, cy * .18f, span * .8f, h * .36f, 172 * intensity);
      p.setStyle(Paint.Style.STROKE);
      p.setStrokeWidth(dp * 1.2f);
      wash(c, glint, cx, cy * .3f, span, h, 246 * intensity);
      p.setAlpha(255);
    }

    @Override
    public void draw(Canvas c) {
      float w = getBounds().width(), h = getBounds().height();
      if (w < 1 || h < 1) return;
      rect.set(.6f * dp, .6f * dp, w - .6f * dp, h - .6f * dp);
      if (kind == TOUCH) {
        pressed(c, w, h);
        return;
      }
      path.reset();
      path.addRoundRect(rect, r, r, Path.Direction.CW);
      int mark = c.save();
      c.clipPath(path);
      p.setStyle(Paint.Style.FILL);
      p.setShader(null);
      p.setColor(0xffffffff);
      if (kind == BLUE) {
        p.setShader(g(0, 0, w * .56f, h * 1.7f, 0xff4fa9ff, 0xff237aff, 0xff2757ec, 0xff4054ef));
      } else if (kind == LIGHT) {
        p.setColor(
            night
                ? (view.hasFocus() ? 0xd8283957 : 0xa61d304e)
                : (view.hasFocus() ? 0xf8ffffff : 0x9affffff));
      } else {
        if (blur != null) {
          view.getLocationInWindow(pos);
          sample.set(frame);
          sample.offset(origin[0] - pos[0], origin[1] - pos[1]);
          float dilation = kind == LIST ? .004f : kind == PANEL ? .038f : .018f;
          sample.inset(-frame.width() * dilation, -frame.height() * dilation);
          if (kind != LIST) sample.offset(x * 6 * dp, y * 4 * dp);
          p.setColorFilter(filter);
          if(kind == LIST) {
            // Let the panorama's curved edges continue through the list, keeping type opaque.
            c.drawBitmap(scene,null,sample,p);
            p.setAlpha(66);
          }
          c.drawBitmap(blur, null, sample, p);
          p.setAlpha(255);
          p.setColorFilter(null);
        }
        if (night) {
          if(kind==LIST) p.setShader(g(0,0,w,h,0xad0d192f,0x9411203b,0xb4161b35));
          else if (kind == PAPER) p.setShader(g(0, 0, w, h, 0xf00d192f, 0xe011203b, 0xf2161b35));
          else if (kind == PANEL) p.setShader(g(0, 0, w, h, 0xca233455, 0x98101c36, 0xc522294b));
          else p.setShader(g(0, 0, w, h, 0xd4213454, 0xaf182748, 0xca1c2c4b));
        } else if(kind==LIST) p.setShader(g(0,0,w,h,0xbeffffff,0xaafaffff,0xbdffffff));
        else if (kind == PAPER) p.setShader(g(0, 0, w, h, 0xecffffff, 0xd5ffffff, 0xf6ffffff));
        else if (kind == CHIP) p.setShader(g(0, 0, w, h, 0xcdffffff, 0x7af6fbff, 0xbfffffff));
        else p.setShader(g(0, 0, w, h, 0xa9ffffff, 0x66f4faff, 0x80ffffff, 0x9affffff));
      }
      c.drawRect(0, 0, w, h, p);
      if (kind != LIGHT) {
        float glow = (.46f + .43f * (float) Math.cos(phase * 5) + x * .18f) * w;
        spot(
            c,
            p,
            glow,
            -r * .38f,
            Math.min(w * .63f, h * 1.56f),
            kind == BLUE ? 0x51c5fbff : night ? 0x1d86baff : 0x58ffffff);
        p.setShader(
            g(0, 0, 0, Math.min(h * .35f, 15 * dp), night ? 0x1bafcbff : 0x5affffff, 0x00ffffff));
        c.drawRect(0, 0, w, Math.min(h * .35f, 15 * dp), p);
      }
      if (kind == PANEL || kind == BLUE || kind == CHIP) {
        float arc = Math.min(h * .4f, 13 * dp);
        p.setShader(g(0, h - arc, 0, h, 0x003959ad, 0x113959ad, night ? 0x2293bafa : 0x5dffffff));
        c.drawRect(0, h - arc, w, h, p);
        p.setStyle(Paint.Style.STROKE);
        p.setStrokeWidth(dp * (night ? 1.5f : 2f));
        p.setShader(
            g(
                0,
                0,
                w,
                h,
                night ? 0x286ecfff : 0x96ffffff,
                0x00ffffff,
                0x11ffffff,
                0x00ffffff,
                night ? 0x245995dd : 0x99ffffff));
        c.drawRoundRect(rect, r, r, p);
      }
      pressed(c, w, h);
      c.restoreToCount(mark);
      p.setStyle(Paint.Style.STROKE);
      p.setStrokeWidth(dp * 1.18f);
      float offset = w * .34f * (float) Math.sin(phase * 5) + x * w * .2f;
      p.setShader(
          night
              ? g(offset, 0, w + offset, h, 0x6590caff, 0x20375d87, 0x3971a1de, 0x365568ac)
              : g(
                  offset,
                  0,
                  w + offset,
                  h,
                  0xffffffff,
                  0x52ffffff,
                  0xdcffffff,
                  0x58ffffff,
                  0xffffffff));
      c.drawRoundRect(rect, r, r, p);
      if (kind == LIGHT && view.hasFocus()) {
        p.setShader(null);
        p.setColor(0xaa397eff);
        p.setStrokeWidth(1.3f * dp);
        c.drawRoundRect(rect, r, r, p);
      }
    }

    @Override
    public void getOutline(Outline o) {
      o.setRoundRect(getBounds(), r);
      o.setAlpha(kind == BLUE ? .63f : .44f);
    }

    @Override
    public boolean isStateful() {
      return true;
    }

    @Override
    protected boolean onStateChange(int[] state) {
      invalidateSelf();
      return true;
    }

    @Override
    public void setAlpha(int value) {}

    @Override
    public void setColorFilter(ColorFilter colorFilter) {}

    @Override
    public int getOpacity() {
      return PixelFormat.TRANSLUCENT;
    }
  }
}
