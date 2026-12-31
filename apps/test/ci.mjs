import { spec } from 'node:test/reporters';
import { relative, sep } from 'node:path';
import { Readable } from 'node:stream';

// Keep full diagnostics in the job log. Only the test name and location
// belong in public check annotations, never assertion values or fixtures.
const escape = value => value.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');

export default async function* report(events) {
  async function* annotate() {
    for await (const event of events) {
      if (event.type === 'test:fail') {
        const { file, line, name } = event.data;
        const path = file && relative(process.env.GITHUB_WORKSPACE || process.cwd(), file).split(sep).join('/');
        const location = path && line ? ` file=${escape(path).replaceAll(',', '%2C').replaceAll(':', '%3A')},line=${line}` : '';
        process.stderr.write(`::error${location}::${escape(name)}\n`);
      }
      yield event;
    }
  }
  yield* Readable.from(annotate()).compose(new spec());
}
