using Microsoft.Data.Sqlite;
using System.Text.Json;

namespace Intervu;

public record Turn(long Id, string Role, long Ms, string Lang, string Text, string Translation, string Answer,List<Citation> Sources,string TranslationStatus,long EndMs);
public record Meeting(string Id, string Title, string Resume, string Job, string Status, string Summary, string Mode,string? At);
public record InterviewQuestion(long QuestionId,int Revision,int Attempt,long Turn,long[] SourceTurns,string Text,long Ms,long End,string Status,string Answer="",List<Citation>? Sources=null,long? FirstVisibleMs=null);
public record CaptureGap(string Role,long Ms,long End,string Reason);

public sealed class Store
{
    private readonly string connectionString;
    public Store(string folder)
    {
        Directory.CreateDirectory(folder);
        connectionString = new SqliteConnectionStringBuilder { DataSource = Path.Combine(folder, "desk.sqlite3"), ForeignKeys=true }.ToString();
        Exec("""
          PRAGMA journal_mode=WAL;
          CREATE TABLE IF NOT EXISTS meetings(id TEXT PRIMARY KEY, title TEXT, resume TEXT, job TEXT, status TEXT, summary TEXT DEFAULT '');
          CREATE TABLE IF NOT EXISTS turns(id INTEGER PRIMARY KEY, meeting TEXT NOT NULL REFERENCES meetings(id), role TEXT, ms INTEGER, lang TEXT, text TEXT, translation TEXT DEFAULT '', answer TEXT DEFAULT '');
          CREATE INDEX IF NOT EXISTS timeline ON turns(meeting,ms,id);
          CREATE TABLE IF NOT EXISTS answer_sources(turn INTEGER PRIMARY KEY REFERENCES turns(id), refs TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS questions(meeting TEXT NOT NULL REFERENCES meetings(id),question_id INTEGER NOT NULL,revision INTEGER NOT NULL,
              attempt INTEGER NOT NULL,turn INTEGER NOT NULL REFERENCES turns(id),source_turns TEXT NOT NULL,text TEXT NOT NULL,ms INTEGER NOT NULL,
              end_ms INTEGER NOT NULL,status TEXT NOT NULL,answer TEXT NOT NULL DEFAULT '',sources TEXT NOT NULL DEFAULT '[]',first_visible_ms INTEGER,PRIMARY KEY(meeting,question_id,revision));
          CREATE TABLE IF NOT EXISTS capture_gaps(meeting TEXT NOT NULL REFERENCES meetings(id),role TEXT NOT NULL,ms INTEGER NOT NULL,end_ms INTEGER NOT NULL,reason TEXT NOT NULL,
              UNIQUE(meeting,role,ms,end_ms,reason));
          UPDATE meetings SET status='interrupted' WHERE status='live';
          UPDATE questions SET status='interrupted' WHERE status IN ('queued','sent','streaming');
          """);
        using var db=Open();
        using var modeColumn=Command(db,"SELECT COUNT(*) FROM pragma_table_info('meetings') WHERE name='mode'");
        if((long)modeColumn.ExecuteScalar()! == 0)Exec("ALTER TABLE meetings ADD COLUMN mode TEXT NOT NULL DEFAULT 'assisted'");
        using var timeColumn=Command(db,"SELECT COUNT(*) FROM pragma_table_info('meetings') WHERE name='created_at'");
        if((long)timeColumn.ExecuteScalar()! == 0)Exec("ALTER TABLE meetings ADD COLUMN created_at TEXT");
        using var column=Command(db,"SELECT COUNT(*) FROM pragma_table_info('turns') WHERE name='translation_status'");
        if((long)column.ExecuteScalar()! == 0)
            Exec("ALTER TABLE turns ADD COLUMN translation_status TEXT NOT NULL DEFAULT 'unknown'");
        using var endColumn=Command(db,"SELECT COUNT(*) FROM pragma_table_info('turns') WHERE name='end_ms'");
        if((long)endColumn.ExecuteScalar()! == 0)
            Exec("ALTER TABLE turns ADD COLUMN end_ms INTEGER");
        using var visibleColumn=Command(db,"SELECT COUNT(*) FROM pragma_table_info('questions') WHERE name='first_visible_ms'");
        if((long)visibleColumn.ExecuteScalar()! == 0)
            Exec("ALTER TABLE questions ADD COLUMN first_visible_ms INTEGER");
        Exec("UPDATE turns SET translation_status='completed' WHERE translation<>'' AND translation_status='unknown'; UPDATE turns SET translation_status='cancelled' WHERE translation_status='pending'");
    }
    private SqliteConnection Open()
    {
        var db = new SqliteConnection(connectionString);
        db.Open();
        return db;
    }
    private static SqliteCommand Command(SqliteConnection db,string sql,params object[] values)
    {
        var cmd=db.CreateCommand(); cmd.CommandText=sql;
        for (int i=0;i<values.Length;i++) cmd.Parameters.AddWithValue("$p"+i,values[i]);
        return cmd;
    }
    private void Exec(string sql,params object[] values)
    {
        using var db=Open(); using var cmd=Command(db,sql,values); cmd.ExecuteNonQuery();
    }
    public string Create(string title,string resume,string job,string mode="assisted")
    {
        var id=Guid.NewGuid().ToString("N"); Exec("INSERT INTO meetings(id,title,resume,job,status,mode,created_at) VALUES($p0,$p1,$p2,$p3,'live',$p4,$p5)",id,title,resume,job,mode,DateTime.UtcNow.ToString("o")); return id;
    }
    public Meeting Get(string id)
    {
        using var db=Open();using var cmd=Command(db,"SELECT id,title,resume,job,status,summary,mode,created_at FROM meetings WHERE id=$p0",id);
        using var row=cmd.ExecuteReader(); if(!row.Read()) throw new InvalidOperationException("找不到場次");
        return new(row.GetString(0),row.GetString(1),row.GetString(2),row.GetString(3),row.GetString(4),row.GetString(5),row.GetString(6),row.IsDBNull(7)?null:row.GetString(7));
    }
    public object History()
    {
        using var db=Open();using var cmd=Command(db,"SELECT id,title,status,created_at FROM meetings ORDER BY rowid DESC");
        using var r=cmd.ExecuteReader();var list=new List<object>();while(r.Read())list.Add(new{id=r.GetString(0),title=r.GetString(1),status=r.GetString(2),at=r.IsDBNull(3)?null:r.GetString(3)});return list;
    }
    public long Append(string meeting,string role,long ms,long endMs,string lang,string text,string translationStatus="pending")
    {
        if(ms<0 || endMs<ms)throw new ArgumentException("Invalid segment timing.");
        using var db=Open();using var cmd=Command(db,"INSERT INTO turns(meeting,role,ms,lang,text,translation_status,end_ms) VALUES($p0,$p1,$p2,$p3,$p4,$p6,$p5); SELECT last_insert_rowid();",meeting,role,ms,lang,text,endMs,translationStatus);
        return (long)cmd.ExecuteScalar()!;
    }
    public List<Turn> Turns(string id)
    {
        using var db=Open();using var cmd=Command(db,"SELECT id,role,ms,lang,text,translation,answer,s.refs,translation_status,coalesce(end_ms,ms) FROM turns LEFT JOIN answer_sources s ON s.turn=turns.id WHERE meeting=$p0 ORDER BY ms,id",id);
        using var r=cmd.ExecuteReader();var rows=new List<Turn>();
        while(r.Read()) rows.Add(new(r.GetInt64(0),r.GetString(1),r.GetInt64(2),r.GetString(3),r.GetString(4),r.GetString(5),r.GetString(6),r.IsDBNull(7)?[]:JsonSerializer.Deserialize<List<Citation>>(r.GetString(7))!,r.GetString(8),r.GetInt64(9)));
        return rows;
    }
    public void Translate(long id,string text)=>Exec("UPDATE turns SET translation=$p0,translation_status='completed' WHERE id=$p1",text,id);
    public void TranslationStatus(long id,string status)=>Exec("UPDATE turns SET translation_status=$p0 WHERE id=$p1 AND translation_status<>'completed'",status,id);

    public List<InterviewQuestion> Questions(string meeting)
    {
        using var db=Open();
        using var cmd=Command(db,"SELECT question_id,revision,attempt,turn,source_turns,text,ms,end_ms,status,answer,sources,first_visible_ms FROM questions WHERE meeting=$p0 ORDER BY ms,question_id,revision",meeting);
        using var r=cmd.ExecuteReader();
        var result=new List<InterviewQuestion>();
        while(r.Read()) result.Add(new(r.GetInt64(0),r.GetInt32(1),r.GetInt32(2),r.GetInt64(3),
            JsonSerializer.Deserialize<long[]>(r.GetString(4))!,r.GetString(5),r.GetInt64(6),r.GetInt64(7),r.GetString(8),r.GetString(9),JsonSerializer.Deserialize<List<Citation>>(r.GetString(10)),r.IsDBNull(11)?null:r.GetInt64(11)));
        return result;
    }
    public bool QuestionState(string meeting,InterviewQuestion q,Action<int,int,long>? onSuperseded=null)
    {
        if(q.QuestionId<=0 || q.Revision<1 || q.Attempt<1 || q.SourceTurns.Length==0 || q.SourceTurns.Distinct().Count()!=q.SourceTurns.Length ||
            !q.SourceTurns.Contains(q.Turn) || q.Ms<0 || q.End<q.Ms || string.IsNullOrWhiteSpace(q.Text) || q.Text.Length>4000 ||
            q.Status is not ("queued" or "sent" or "streaming" or "completed" or "failed" or "interrupted"))throw new ArgumentException("Invalid question state.");
        var refs=JsonSerializer.Serialize(q.SourceTurns);
        using var db=Open();using var tx=db.BeginTransaction();
        using var cmd=Command(db,"""
            INSERT INTO questions(meeting,question_id,revision,attempt,turn,source_turns,text,ms,end_ms,status)
            SELECT $p0,$p1,$p2,$p3,$p4,$p5,$p6,$p7,$p8,$p9
            WHERE EXISTS(SELECT 1 FROM turns WHERE meeting=$p0 AND role='interviewer' AND id=$p1)
              AND NOT EXISTS(SELECT 1 FROM json_each($p5) j WHERE NOT EXISTS(SELECT 1 FROM turns WHERE meeting=$p0 AND role='interviewer' AND id=j.value))
              AND NOT EXISTS(SELECT 1 FROM questions WHERE meeting=$p0 AND question_id=$p1 AND revision>$p2)
            ON CONFLICT(meeting,question_id,revision) DO UPDATE SET attempt=excluded.attempt,status=excluded.status,
              first_visible_ms=CASE WHEN excluded.attempt=questions.attempt THEN questions.first_visible_ms END
            WHERE questions.turn=excluded.turn AND questions.source_turns=excluded.source_turns AND questions.text=excluded.text AND
                ((excluded.attempt=questions.attempt AND (questions.status=excluded.status
                 OR questions.status='queued' OR (questions.status='sent' AND excluded.status<>'queued')
                 OR (questions.status='streaming' AND excluded.status IN ('completed','failed','interrupted'))))
                 OR (excluded.attempt=questions.attempt+1 AND questions.status IN ('failed','interrupted') AND excluded.status IN ('queued','sent')))
            """,meeting,q.QuestionId,q.Revision,q.Attempt,q.Turn,refs,q.Text,q.Ms,q.End,q.Status);
        cmd.Transaction=tx;var applied=cmd.ExecuteNonQuery()>0;
        List<(int Revision,int Attempt,long Turn)> superseded=[];
        if(applied){
            using var old=Command(db,"UPDATE questions SET status='interrupted' WHERE meeting=$p0 AND question_id=$p1 AND revision<$p2 AND status IN ('queued','sent','streaming') RETURNING revision,attempt,turn",meeting,q.QuestionId,q.Revision);
            old.Transaction=tx;
            using var rows=old.ExecuteReader();
            while(rows.Read())superseded.Add((rows.GetInt32(0),rows.GetInt32(1),rows.GetInt64(2)));
        }
        tx.Commit();
        foreach(var prior in superseded)onSuperseded?.Invoke(prior.Revision,prior.Attempt,prior.Turn);
        return applied;
    }
    public bool MarkVisible(string meeting,long questionId,int revision,int attempt,long ms)
    {
        using var db=Open();
        using var cmd=Command(db,"""
            UPDATE questions SET first_visible_ms=$p4 WHERE meeting=$p0 AND question_id=$p1 AND revision=$p2 AND attempt=$p3
              AND first_visible_ms IS NULL AND end_ms<=$p4 AND status IN ('sent','streaming','completed')
            """,meeting,questionId,revision,attempt,ms);
        return cmd.ExecuteNonQuery()==1;
    }
    public void AddGap(string id,CaptureGap gap)
    {
        if(gap.Ms<0||gap.End<gap.Ms||gap.Role is not ("interviewer" or "candidate" or "unknown" or "reference")||string.IsNullOrWhiteSpace(gap.Reason)||gap.Reason.Length>600)
            throw new ArgumentException("Invalid audio gap.");
        Exec("INSERT OR IGNORE INTO capture_gaps(meeting,role,ms,end_ms,reason) VALUES($p0,$p1,$p2,$p3,$p4)",id,gap.Role,gap.Ms,gap.End,gap.Reason);
    }
    public List<CaptureGap> Gaps(string id){
        using var db=Open();using var cmd=Command(db,"SELECT role,ms,end_ms,reason FROM capture_gaps WHERE meeting=$p0 ORDER BY ms",id);
        using var r=cmd.ExecuteReader();var gaps=new List<CaptureGap>();
        while(r.Read())gaps.Add(new(r.GetString(0),r.GetInt64(1),r.GetInt64(2),r.GetString(3)));
        return gaps;
    }
    public void Delete(string id){
        using var db=Open();using var tx=db.BeginTransaction();
        using var cmd=Command(db,"""
            DELETE FROM questions WHERE meeting=$p0;
            DELETE FROM capture_gaps WHERE meeting=$p0;
            DELETE FROM answer_sources WHERE turn IN (SELECT id FROM turns WHERE meeting=$p0);
            DELETE FROM turns WHERE meeting=$p0;
            DELETE FROM meetings WHERE id=$p0;
            """,id);
        cmd.Transaction=tx;cmd.ExecuteNonQuery();tx.Commit();
    }
    public void AssignSpeaker(string meeting,long turn,string role)
    {
        using var db=Open();using var cmd=Command(db,"UPDATE turns SET role=$p0 WHERE meeting=$p1 AND id=$p2 AND role='unknown'",role,meeting,turn);
        if(cmd.ExecuteNonQuery()!=1)throw new Exception("This segment is no longer unassigned.");
    }
    public bool Answer(string meeting,long id,string text,List<Citation> sources,InterviewQuestion? question){
        using var db=Open();using var tx=db.BeginTransaction();
        if(question is not null){
            using var complete=Command(db,"UPDATE questions SET status='completed',answer=$p4,sources=$p5 WHERE meeting=$p0 AND question_id=$p1 AND revision=$p2 AND attempt=$p3 AND status IN ('sent','streaming')",meeting,question.QuestionId,question.Revision,question.Attempt,text,JsonSerializer.Serialize(sources));
            complete.Transaction=tx;if(complete.ExecuteNonQuery()!=1)return false;
        }
        using var cmd=Command(db,"UPDATE turns SET answer=$p0 WHERE id=$p1; INSERT OR REPLACE INTO answer_sources(turn,refs) VALUES($p1,$p2)",text,id,JsonSerializer.Serialize(sources));
        cmd.Transaction=tx;cmd.ExecuteNonQuery();tx.Commit();return true;
    }
    public void Finish(string id)=>Exec("UPDATE meetings SET status='saved' WHERE id=$p0; UPDATE questions SET status='interrupted' WHERE meeting=$p0 AND status IN ('queued','sent','streaming')",id);
    public void Summary(string id,string text)=>Exec("UPDATE meetings SET summary=$p0 WHERE id=$p1",text,id);
}
