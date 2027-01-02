import { DatabaseSync } from 'node:sqlite';
import type { Database } from './sqlNotes.js';

// Only disposable, in-process databases. There is deliberately no path
// parameter, environment lookup, extension loading or persistent journal.
export function memorySqlite() {
  const connection=new DatabaseSync(':memory:',{enableForeignKeyConstraints:true,allowExtension:false});
  connection.exec(`PRAGMA temp_store=MEMORY; PRAGMA trusted_schema=OFF; PRAGMA page_size=4096; PRAGMA max_page_count=32768;`);
  const db:Database={
    prepare(sql) {
      // Delay preparation until execution: a batch can create a table and
      // then refer to it in the very next statement.
      const bind=(...values:(string|number|null)[])=>({bind,all() {
        return {success:true,results:connection.prepare(sql).all(...values)};
      }});
      return bind();
    },
    async batch(statements) {
      connection.exec('BEGIN');
      try {
        const results=statements.map(statement=>{
          const result=statement.all();
          if(result instanceof Promise) throw Error('Expected local SQLite statements.');
          return result;
        });
        connection.exec('COMMIT');
        return results;
      } catch(error) {
        if(connection.isTransaction) connection.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return {...db,connection};
}
