package io.localmail.huemail;

import android.graphics.*;
import android.view.View;

/** A small armillary sphere etched into the project cover. */
final class ResearchArt extends View {
  private final MailActivity app;
  private final Path border = new Path();
  private final Paint pen = new Paint(Paint.ANTI_ALIAS_FLAG);
  private final RectF oval = new RectF();
  private Shader cover, planet, shine;

  ResearchArt(MailActivity a) {
    super(a);
    app = a;
    setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
  }

  @Override
  protected void onSizeChanged(int w, int h, int ow, int oh) {
    if (w == 0 || h == 0) return;
    border.rewind();
    border.addRoundRect(.5f, .5f, w - .5f, h - .5f, app.d(23), app.d(23), Path.Direction.CW);
    cover =
        Glass.g(
            0,
            0,
            w,
            h,
            app.dark ? 0xfa102347 : 0xf119428e,
            app.dark ? 0xf7233a77 : 0xf13360bb,
            app.dark ? 0xe3196084 : 0xf17cbfdc);
    planet =
        new RadialGradient(
            -12,
            -19,
            61,
            new int[] {0xd9eaffff, 0x806decff, 0x632577de, 0xc6b4dfff},
            new float[] {0, .32f, .71f, 1},
            Shader.TileMode.CLAMP);
    shine =
        new RadialGradient(
            -2, -2, 7, new int[] {0xffffffff, 0xffccfaff, 0xff5ca5ed}, null, Shader.TileMode.CLAMP);
  }

  private void satellite(Canvas c, float x, float y, float k) {
    c.save();
    c.translate(x, y);
    c.scale(k, k);
    pen.setStyle(Paint.Style.FILL);
    pen.setShader(null);
    pen.setColor(0x305ff4ff);
    c.drawCircle(0, 0, 10, pen);
    pen.setShader(shine);
    c.drawCircle(0, 0, 5.7f, pen);
    pen.setShader(null);
    c.restore();
  }

  @Override
  protected void onDraw(Canvas c) {
    if (cover == null) return;
    c.save();
    c.clipPath(border);
    pen.setStyle(Paint.Style.FILL);
    pen.setShader(cover);
    c.drawPath(border, pen);
    pen.setShader(null);
    float size = Math.min(getWidth() * .41f, getHeight() * 1.26f);
    c.translate(getWidth() - size * .49f, getHeight() * .54f);
    c.scale(size / 150f, size / 150f);
    pen.setColor(0x90dcffff);
    for (int i = 1; i < 54; i++)
      c.drawCircle((i * 59 % 164) - 88, (i * i * 41 % 151) - 76, i % 5 == 0 ? 1.1f : .49f, pen);
    c.rotate(-28);
    pen.setStyle(Paint.Style.STROKE);
    pen.setStrokeWidth(.8f);
    for (int i = 0; i < 3; i++) {
      pen.setColor(i == 0 ? 0xa5d4ffff : 0x60d2edff);
      c.drawOval(-70 - i * 14, -20 - i * 10, 70 + i * 14, 20 + i * 10, pen);
    }
    pen.setStyle(Paint.Style.FILL);
    pen.setShader(planet);
    c.drawCircle(0, 0, 39, pen);
    pen.setShader(null);
    pen.setStyle(Paint.Style.STROKE);
    pen.setColor(0xb7e9ffff);
    c.drawCircle(0, 0, 39, pen);
    pen.setColor(0x66d7f6ff);
    pen.setStrokeWidth(.65f);
    for (int i = 1; i <= 3; i++) c.drawOval(-i * 11, -39, i * 11, 39, pen);
    for (int i = -2; i <= 2; i++) {
      float y = i * 12f, x = (float) Math.sqrt(39 * 39 - y * y);
      c.drawOval(-x, y - 5, x, y + 5, pen);
    }
    pen.setColor(0xe0edffff);
    pen.setStrokeWidth(1.4f);
    oval.set(-70, -20, 70, 20);
    c.drawArc(oval, 0, 180, false, pen);
    satellite(c, 53, 13, 1);
    satellite(c, -56, -12, .62f);
    satellite(c, -24, 29, .4f);
    c.restore();
    pen.setStyle(Paint.Style.STROKE);
    pen.setStrokeWidth(1.5f);
    pen.setColor(0x93ffffff);
    c.drawPath(border, pen);
  }
}
