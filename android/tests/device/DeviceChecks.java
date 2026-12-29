package io.localmail.huemail;

import android.app.*;
import android.app.job.*;
import android.content.*;
import android.os.Bundle;

/** Isolated emulator test. Does not log in, send mail or check a live mailbox. */
public final class DeviceChecks extends Instrumentation {
  public void onCreate(Bundle state){super.onCreate(state);start();}
  static void check(boolean pass,String what){if(!pass)throw new AssertionError(what);}
  public void onStart(){
    Context app=getTargetContext();
    Bundle report=new Bundle();
    int code=Activity.RESULT_CANCELED;
    String user="instrumentation-a@hue.edu.cn",other="instrumentation-b@hue.edu.cn";
    Vault vault=new Vault(app,"fixture-creds","hmail.fixture.temporary");
    OfflineStore cache=new OfflineStore(app,user);
    boolean scheduled=false;
    try{
      check(!app.getSharedPreferences("account",Context.MODE_PRIVATE).contains("data"),"Use a blank emulator.");
      check(app.getSystemService(JobScheduler.class).getPendingJob(NewMailJob.JOB)==null,"Existing job");
      vault.clear();cache.clear();
      vault.save(user,"fixture-only");vault.save(other,"also-test-only");
      check(vault.accounts().size()==2&&vault.accounts().get(0)[0].equals(other),"KeyStore: save two accounts");
      vault.remove(other);
      check(vault.accounts().size()==1&&vault.accounts().get(0)[1].equals("fixture-only"),"KeyStore: remove one account");
      report.putString("vault","PASS");
      MailSnapshot s=new MailSnapshot();Mailbox.Item item=new Mailbox.Item();
      item.uid=37;item.validity=11;item.subject="本机离线测试";s.inbox.items.add(item);s.inbox.generation=11;
      s.remember(item,"测试正文");s.toggle(item);cache.write(s);
      MailSnapshot read=cache.load();
      check(read.inbox.items.size()==1&&read.inbox.items.get(0).subject.equals(item.subject),"cache list");
      check(read.pinned(item)&&"测试正文".equals(read.texts.get(MailRules.id(item))),"cache text and pin");
      cache.clear();check(cache.load().inbox.items.isEmpty(),"cache removal");
      report.putString("offline","PASS");
      scheduled=NewMailJob.enable(app,user,s.inbox);
      check(scheduled,"periodic scheduling needs notification permission");
      JobInfo info=app.getSystemService(JobScheduler.class).getPendingJob(NewMailJob.JOB);
      check(info!=null&&info.isPeriodic()&&info.isPersisted()&&info.getIntervalMillis()>=900000L,"job flags");
      NewMailJob.disable(app,user);
      check(app.getSystemService(JobScheduler.class).getPendingJob(NewMailJob.JOB)==null,"job cancellation");
      report.putString("scheduler","PASS");code=Activity.RESULT_OK;
    }catch(Throwable t){report.putString("failure",t.toString());}
    finally{
      if(scheduled)NewMailJob.disable(app,user);
      vault.clear();
      if(!app.getSharedPreferences("account",Context.MODE_PRIVATE).contains("data"))cache.clear();
      finish(code,report);
    }
  }
}
