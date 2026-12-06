import { configure } from '@testing-library/react';

// Under a full CI run (every package's tests at once) a page can take over a second to settle;
// findBy* and waitFor wait up to 5 s instead of 1 s. Passing tests are no slower.
configure({ asyncUtilTimeout: 5_000 });
