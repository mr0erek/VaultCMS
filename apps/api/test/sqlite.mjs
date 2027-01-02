import { DatabaseSync } from 'node:sqlite';

// Match the subset of the D1 binding used by the private adapters.
export function sqlite(t) {
  const connection=new DatabaseSync(':memory:');
  t.after(()=>connection.close());
  const prepare=sql=>{
    // A D1 batch can create a table and then index it in the same transaction.
    const bind=(...values)=>({bind,all:()=>({success:true,results:connection.prepare(sql).all(...values)})});
    return bind();
  };
  return {prepare,connection,async batch(statements) {
    connection.exec('BEGIN');
    try {
      const results=[];
      for(const statement of statements) results.push(statement.all());
      connection.exec('COMMIT');
      return results;
    } catch(error) {
      connection.exec('ROLLBACK');
      throw error;
    }
  }};
}
