package io.localmail.huemail;

import android.content.Context;
import android.graphics.*;
import android.view.View;

final class Symbol extends View {
  String id;
  int ink;
  private final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
  private final Path a = new Path();

  Symbol(Context c, String name, int color) {
    super(c);
    id = name;
    ink = color;
  }

  private void line(Canvas c, float... coords) {
    a.rewind();
    a.moveTo(coords[0], coords[1]);
    for (int j = 2; j < coords.length; j += 2) a.lineTo(coords[j], coords[j + 1]);
    c.drawPath(a, p);
  }

  @Override
  protected void onDraw(Canvas c) {
    int save = c.save();
    float size = Math.min(getWidth(), getHeight());
    c.translate(getWidth() * .5f, getHeight() * .5f);
    float scale = Math.min(size / 24f, getResources().getDisplayMetrics().density);
    c.scale(scale, scale);
    c.translate(-12, -12);
    p.setStrokeWidth(1.8f);
    p.setColor(ink);
    p.setStyle(Paint.Style.STROKE);
    p.setStrokeCap(Paint.Cap.ROUND);
    p.setStrokeJoin(Paint.Join.ROUND);
    switch (id) {
      case "research":
        line(c, 8, 3, 16, 3);
        line(c, 10, 3, 10, 9, 3.5f, 19, 4.5f, 21, 19.5f, 21, 20.5f, 19, 14, 9, 14, 3);
        line(c, 7, 14, 10, 13, 14, 15, 17, 14);
        break;
      case "atlas":
        line(c,12,8,12,12,5,12,5,16);
        line(c,12,12,19,12,19,16);
        c.drawCircle(12,5,2.8f,p); c.drawCircle(5,19,2.8f,p);c.drawCircle(19,19,2.8f,p);
        break;
      case "bookmark":
        line(c,5,21,5,3,19,3,19,21,12,16,5,21);
        break;
      case "target":
        c.drawCircle(12,12,9.5f,p);c.drawCircle(12,12,5.3f,p);
        p.setStyle(Paint.Style.FILL);c.drawCircle(12,12,1.7f,p);
        break;
      case "vibration":
        c.drawRoundRect(7,4,17,20,2,2,p);
        line(c,4,8,4,16);
        line(c,20,8,20,16);
        line(c,1,10,1,14);
        line(c,23,10,23,14);
        break;
      case "menu":
        line(c, 3, 5.5f, 21, 5.5f);
        line(c, 3, 12, 21, 12);
        line(c, 3, 18.5f, 21, 18.5f);
        break;
      case "check":
        line(c, 4, 12.5f, 9, 17.5f, 20, 6.5f);
        break;
      case "select":
        c.drawRoundRect(3, 3, 21, 21, 3, 3, p);
        if (isSelected()) line(c, 6.5f, 12, 10.2f, 15.7f, 17.6f, 8.3f);
        break;
      case "plus":
        line(c, 4, 12, 20, 12);
        line(c, 12, 4, 12, 20);
        break;
      case "filter":
        line(c, 3, 6, 21, 6);
        line(c, 6, 12, 18, 12);
        line(c, 9, 18, 15, 18);
        break;
      case "history":
        c.drawArc(3, 3, 21, 21, 220, 285, false, p);
        line(c, 3, 3, 3, 9, 9, 9);
        line(c, 12, 7, 12, 12, 15, 14);
        break;
      case "read":
        line(c, 3, 9, 12, 3, 21, 9, 21, 20, 3, 20, 3, 9, 12, 15, 21, 9);
        break;
      case "newmail":
        c.drawRoundRect(2.5f, 6, 21.5f, 19.5f, 3, 3, p);
        line(c, 3, 7, 12, 13, 19, 8);
        p.setStyle(Paint.Style.FILL);
        c.drawCircle(20, 5, 3.4f, p);
        break;
      case "moon":
        a.rewind();
        a.moveTo(20.5f, 14.3f);
        a.cubicTo(17.3f, 23.5f, 3, 22.2f, 3.3f, 11.7f);
        a.cubicTo(3.3f, 7, 6.8f, 3.5f, 11, 3.1f);
        a.cubicTo(6.6f, 10, 13.5f, 17.8f, 20.5f, 14.3f);
        c.drawPath(a, p);
        break;
      case "sun":
        c.drawCircle(12, 12, 4, p);
        for (int j = 0; j < 8; j++) {
          line(c, 12, 2, 12, 4);
          c.rotate(45, 12, 12);
        }
        break;
      case "system":
        c.drawCircle(12, 12, 8.6f, p);
        p.setStyle(Paint.Style.FILL);
        c.drawArc(3.4f, 3.4f, 20.6f, 20.6f, 90, 180, true, p);
        break;
      case "inbox":
        line(
            c, 2.5f, 13, 6, 4.5f, 18, 4.5f, 21.5f, 13, 21.5f, 19.5f, 2.5f, 19.5f, 2.5f, 13, 8, 13,
            10, 15.5f, 14, 15.5f, 16, 13, 21.5f, 13);
        break;
      case "archive":
        c.drawRoundRect(2.5f, 3.8f, 21.5f, 8.1f, 1.2f, 1.2f, p);
        line(c, 4.2f, 8.4f, 4.2f, 19.8f, 19.8f, 19.8f, 19.8f, 8.4f);
        line(c, 10, 12.4f, 14, 12.4f);
        break;
      case "folder":
        line(c, 2.5f, 19, 2.5f, 5, 9, 5, 11.5f, 8, 21, 8, 21, 19, 2.5f, 19);
        break;
      case "dots":
        p.setStyle(Paint.Style.FILL);
        for (int j = 5; j <= 19; j += 7) c.drawCircle(j, 12, 1.7f, p);
        break;
      case "compose":
        line(c, 13, 4, 4, 4, 4, 20, 20, 20, 20, 12);
        line(c, 9, 15, 10, 11.7f, 18.7f, 3, 21, 5.3f, 12.3f, 14, 9, 15);
        break;
      case "trash":
        line(c, 3, 6, 21, 6);
        line(c, 9, 6, 9, 3, 15, 3, 15, 6);
        line(c, 5, 6, 6.1f, 21, 17.9f, 21, 19, 6);
        line(c, 10, 10, 10, 17);
        line(c, 14, 10, 14, 17);
        break;
      case "next":
        line(c, 9, 6, 15, 12, 9, 18);
        break;
      case "reply":
        line(c, 10, 5, 3, 11, 10, 17, 10, 13);
        a.rewind();
        a.moveTo(10, 13);
        a.quadTo(18, 13, 21, 19);
        a.quadTo(21, 9, 10, 9);
        a.lineTo(10, 5);
        c.drawPath(a, p);
        break;
      case "forward":
        line(c, 14, 5, 21, 11, 14, 17, 14, 13);
        a.rewind();
        a.moveTo(14, 13);
        a.quadTo(6, 13, 3, 19);
        a.quadTo(3, 9, 14, 9);
        a.lineTo(14, 5);
        c.drawPath(a, p);
        break;
      case "send":
        line(c, 2, 10, 21, 3, 14, 22, 10.5f, 13.5f, 2, 10);
        line(c, 10.5f, 13.5f, 21, 3);
        break;
      case "attach":
        c.rotate(40, 12, 12);
        a.rewind();
        a.moveTo(6, 9);
        a.lineTo(6, 16);
        a.cubicTo(6, 24, 18, 24, 18, 16);
        a.lineTo(18, 6);
        a.cubicTo(18, 0, 9, 0, 9, 6);
        a.lineTo(9, 16);
        a.cubicTo(9, 20, 14.5f, 20, 14.5f, 16);
        a.lineTo(14.5f, 7);
        c.drawPath(a, p);
        break;
      case "unread":
        line(c, 4, 7, 14, 7);
        line(c, 7, 12, 17, 12);
        line(c, 10, 17, 14, 17);
        p.setStyle(Paint.Style.FILL);
        c.drawCircle(19, 7, 2.2f, p);
        break;
      case "mail":
        c.drawRoundRect(2.5f, 4.6f, 21.5f, 19.4f, 3, 3, p);
        line(c, 3, 6.5f, 12, 13, 21, 6.5f);
        break;
      case "lock":
        c.drawRoundRect(4.8f, 10, 19.2f, 21, 3, 3, p);
        c.drawArc(8, 3, 16, 11, 180, 180, false, p);
        line(c, 8, 7, 8, 10);
        line(c, 16, 7, 16, 10);
        line(c, 12, 14.5f, 12, 16.5f);
        break;
      case "eye":
        a.rewind();
        a.moveTo(2, 12);
        a.cubicTo(6, 3, 18, 3, 22, 12);
        a.cubicTo(18, 21, 6, 21, 2, 12);
        c.drawPath(a, p);
        c.drawCircle(12, 12, 3, p);
        if (isSelected()) line(c, 4, 3, 20, 21);
        break;
      case "right":
        line(c, 5, 12, 19, 12);
        line(c, 13, 6, 19, 12, 13, 18);
        break;
      case "back":
        line(c, 15, 5, 8, 12, 15, 19);
        break;
      case "refresh":
        c.drawArc(4, 4, 20, 20, 22, 315, false, p);
        line(c, 20, 4, 20, 10, 14, 10);
        break;
      case "star":
        a.rewind();
        for (int i = 0; i < 10; i++) {
          double t = i * Math.PI / 5;
          float r = (i % 2 == 0) ? 9.8f : 5;
          float x = (float) Math.sin(t) * r + 12, y = 12.5f - (float) Math.cos(t) * r;
          if (i == 0) a.moveTo(x, y);
          else a.lineTo(x, y);
        }
        a.close();
        if (isSelected()) {
          p.setStyle(Paint.Style.FILL);
          p.setColor(0xfff39913);
        }
        c.drawPath(a, p);
        break;
      case "user":
        c.drawCircle(12, 8, 3.75f, p);
        c.drawArc(4.8f, 14, 19.2f, 25, 185, 170, false, p);
        break;
      case "search":
        c.drawCircle(10.4f, 10.4f, 6.4f, p);
        line(c, 15.4f, 15.4f, 20.5f, 20.5f);
        break;
      case "download":
        line(c, 12, 3, 12, 15);
        line(c, 7, 10, 12, 15, 17, 10);
        line(c, 5, 16, 5, 20, 19, 20, 19, 16);
        break;
      case "close":
        line(c, 6, 6, 18, 18);
        line(c, 18, 6, 6, 18);
        break;
    }
    c.restoreToCount(save);
  }
}
