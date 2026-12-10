using Microsoft.Data.Sqlite;
using System.Text.Json;

namespace Intervu;

public record Turn(long Id, string Role, long Ms, string Lang, string Text, string Translation, string Answer,List<Citation> Sources);
public record Meeting(string Id, string Title, string Resume, string Job, string Status, string Summary);

public sealed class Store
{
    private readonly string connectionString;
    public Store(string folder)
    {
        Directory.CreateDirectory(folder);
        connectionString = new SqliteConnectionStringBuilder { DataSource = Path.Combine(folder, "desk.sqlite3") }.ToString();
        Exec("""
          PRAGMA journal_mode=WAL;
          CREATE TABLE IF NOT EXISTS meetings(id TEXT PRIMARY KEY, title TEXT, resume TEXT, job TEXT, status TEXT, summary TEXT DEFAULT '');
          CREATE TABLE IF NOT EXISTS turns(id INTEGER PRIMARY KEY, meeting TEXT NOT NULL REFERENCES meetings(id), role TEXT, ms INTEGER, lang TEXT, text TEXT, translation TEXT DEFAULT '', answer TEXT DEFAULT '');
          CREATE INDEX IF NOT EXISTS timeline ON turns(meeting,ms,id);
          CREATE TABLE IF NOT EXISTS answer_sources(turn INTEGER PRIMARY KEY REFERENCES turns(id), refs TEXT NOT NULL);
          UPDATE meetings SET status='interrupted' WHERE status='live';
          """);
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
    public string Create(string title,string resume,string job)
    {
        var id=Guid.NewGuid().ToString("N"); Exec("INSERT INTO meetings(id,title,resume,job,status) VALUES($p0,$p1,$p2,$p3,'live')",id,title,resume,job); return id;
    }
    public Meeting Get(string id)
    {
        using var db=Open();using var cmd=Command(db,"SELECT id,title,resume,job,status,summary FROM meetings WHERE id=$p0",id);
        using var row=cmd.ExecuteReader(); if(!row.Read()) throw new InvalidOperationException("找不到場次");
        return new(row.GetString(0),row.GetString(1),row.GetString(2),row.GetString(3),row.GetString(4),row.GetString(5));
    }
    public object History()
    {
        using var db=Open();using var cmd=Command(db,"SELECT id,title,status FROM meetings ORDER BY rowid DESC");
        using var r=cmd.ExecuteReader();var list=new List<object>();while(r.Read())list.Add(new{id=r.GetString(0),title=r.GetString(1),status=r.GetString(2)});return list;
    }
    public long Append(string meeting,string role,long ms,string lang,string text)
    {
        using var db=Open();using var cmd=Command(db,"INSERT INTO turns(meeting,role,ms,lang,text) VALUES($p0,$p1,$p2,$p3,$p4); SELECT last_insert_rowid();",meeting,role,ms,lang,text);
        return (long)cmd.ExecuteScalar()!;
    }
    public List<Turn> Turns(string id)
    {
        using var db=Open();using var cmd=Command(db,"SELECT id,role,ms,lang,text,translation,answer,s.refs FROM turns LEFT JOIN answer_sources s ON s.turn=turns.id WHERE meeting=$p0 ORDER BY ms,id",id);
        using var r=cmd.ExecuteReader();var rows=new List<Turn>();
        while(r.Read()) rows.Add(new(r.GetInt64(0),r.GetString(1),r.GetInt64(2),r.GetString(3),r.GetString(4),r.GetString(5),r.GetString(6),r.IsDBNull(7)?[]:JsonSerializer.Deserialize<List<Citation>>(r.GetString(7))!));
        return rows;
    }
    public void Translate(long id,string text)=>Exec("UPDATE turns SET translation=$p0 WHERE id=$p1",text,id);
    public void Answer(long id,string text,List<Citation> sources){
        using var db=Open();using var tx=db.BeginTransaction();
        using var cmd=Command(db,"UPDATE turns SET answer=$p0 WHERE id=$p1; INSERT OR REPLACE INTO answer_sources(turn,refs) VALUES($p1,$p2)",text,id,JsonSerializer.Serialize(sources));
        cmd.Transaction=tx;cmd.ExecuteNonQuery();tx.Commit();
    }
    public void Finish(string id)=>Exec("UPDATE meetings SET status='saved' WHERE id=$p0",id);
    public void Summary(string id,string text)=>Exec("UPDATE meetings SET summary=$p0 WHERE id=$p1",text,id);
}
