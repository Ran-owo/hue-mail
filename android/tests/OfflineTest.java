package io.localmail.huemail;
import java.io.*;

final class OfflineTest{
  private static void expect(boolean ok){if(!ok)throw new AssertionError();}
  public static void main(String[] args)throws Exception{
    expect(SessionPolicy.start(false,false)==SessionPolicy.Route.LOGIN);
    expect(SessionPolicy.start(false,true)==SessionPolicy.Route.LOGIN);
    expect(SessionPolicy.start(true,false)==SessionPolicy.Route.CONNECTING);
    expect(SessionPolicy.start(true,true)==SessionPolicy.Route.CACHED);
    expect(SessionPolicy.result(false,false,true)==SessionPolicy.Route.CACHED);
    expect(SessionPolicy.result(false,false,false)==SessionPolicy.Route.RETRY);
    expect(SessionPolicy.result(true,false,true)==SessionPolicy.Route.INBOX);
    expect(SessionPolicy.result(false,true,true)==SessionPolicy.Route.LOGIN);
    System.out.println("Cold-start, cached session, retry, success and revoked credentials passed");
    Mailbox.Item x=new Mailbox.Item();x.sender="教务处";x.subject="选课安排";
    expect(MailRules.category(x).equals(MailRules.SCHOOL));
    x.sender="快递";x.subject="包裹已到";expect(MailRules.category(x).equals(MailRules.DELIVERY));
    x.subject="登录验证码";expect(MailRules.category(x).equals(MailRules.CODE));
    expect(MailRules.code(x.subject,"本次验证码为 031842，请保密").equals("031842"));
    expect(MailRules.code("Access","206845 is your verification code.").equals("206845"));
    expect(MailRules.code("取件通知","单号 1234567890").isEmpty());
    expect(MailRules.code("登录验证码","当前验证码为1234567890").isEmpty());
    System.out.println("Local categories, OTP leading zero, English OTP and false positive controls passed");
    Mailbox.Page page=new Mailbox.Page();page.generation=915;
    MailSnapshot bag=new MailSnapshot();
    for(int j=135;j>0;j--){
      Mailbox.Item m=new Mailbox.Item();m.validity=915;m.uid=j;m.unread=j!=134;m.subject="第 "+j+" 封";
      page.items.add(m);
    }
    MailRules.Delta first=new MailRules.Delta(0,0,page);expect(first.high==135&&first.unread==0);
    MailRules.Delta later=new MailRules.Delta(915,132,page);expect(later.unread==2);
    expect(new MailRules.Delta(915,later.high,page).unread==0);
    expect(new MailRules.Delta(914,1,page).unread==0);
    expect(new MailRules.Delta(915,137,page).high==137);
    expect(new MailRules.Delta(915,0,page).unread==134);
    System.out.println("New-mail baseline, duplicate suppression, seen filtering, UID reset and high-water mark passed");
    page.items.get(0).messageId="<Paper@EXAMPLE.ORG>";
    bag.replace(page);expect(bag.inbox.items.size()==100);
    for(int i=36;i>=0;i--)bag.remember(page.items.get(i),"文字内容 "+i);
    expect(bag.texts.size()==30);
    bag.toggle(page.items.get(0));
    ByteArrayOutputStream bytes=new ByteArrayOutputStream();
    bag.encode(new DataOutputStream(bytes));
    MailSnapshot decoded=MailSnapshot.decode(new DataInputStream(new ByteArrayInputStream(bytes.toByteArray())));
    expect(decoded.inbox.items.size()==100&&decoded.texts.size()==30&&decoded.pinned(decoded.inbox.items.get(0)));
    expect(decoded.texts.get(MailRules.id(page.items.get(0))).equals("文字内容 0"));
    expect(decoded.inbox.items.get(0).messageId.equals("<Paper@EXAMPLE.ORG>"));
    ByteArrayOutputStream legacy=new ByteArrayOutputStream();
    DataOutputStream v1=new DataOutputStream(legacy);
    v1.writeInt(1);v1.writeLong(915);v1.writeInt(1);
    v1.writeLong(915);v1.writeLong(1);v1.writeLong(100);v1.writeBoolean(true);v1.writeBoolean(false);
    for(String s:new String[]{"a","b","旧邮件","c","d","e","正文"})v1.writeUTF(s);
    v1.writeInt(0);
    MailSnapshot old=MailSnapshot.decode(new DataInputStream(new ByteArrayInputStream(legacy.toByteArray())));
    expect(old.inbox.items.get(0).messageId.isEmpty() && old.texts.containsValue("正文"));
    expect(Mailbox.archiveRank("Archive",false)<Mailbox.archiveRank("归档",false));
    expect(Mailbox.archiveRank("旧邮件",true)==0);
    decoded.toggle(page.items.get(0));expect(!decoded.pinned(page.items.get(0)));
    decoded.replace(new Mailbox.Page());expect(decoded.texts.isEmpty());
    try{MailSnapshot.decode(new DataInputStream(new ByteArrayInputStream(new byte[2])));throw new AssertionError();}
    catch(IOException expected){}
    System.out.println("Cache roundtrip, bounded history, pins, eviction and invalid snapshot passed");
  }
}
