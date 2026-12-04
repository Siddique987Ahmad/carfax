import { writeFileSync } from 'node:fs';
import { reportCssModule } from './build-css.ts';

writeFileSync(new URL('../src/report-css.ts', import.meta.url), await reportCssModule());
console.log('wrote src/report-css.ts');
