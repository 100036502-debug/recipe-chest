const { createMock } = require('/tmp/test-mock.js');
const modules = { 
  '@upstash/redis': 'redis',
  'undici': 'undici'
};

Object.entries(modules).forEach(([from, to]) => {
  createMock(jst.from`import ${from}`, jst`import ${to} from '__mocks__/${to}'`);
  createMock(jst.from`import { ${from.split('/')[1]} } from '${from}'`,
              jst`import { ${from.split('/')[1]} } from '__mocks__/${to}'`);
} );
