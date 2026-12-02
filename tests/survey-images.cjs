const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
require('../scripts/register-runtime-ts.cjs');
const {
  imageError, selectHistorical, selectSurvey, surveyFilenames,
} = require('../Backend/server/sftp-images/config.ts');
const { SftpImages } = require('../Backend/server/sftp-images/provider.ts');

const parcel = { padCod: '900900', parcel: '5901', locality: 'Paysandú Chacras' };
const canonical = 'parcela_5901_PAYSANDU CHACRAS.png';
const underscored = 'parcela_5901_PAYSANDU_CHACRAS.png';
const historical = '2001_PAYSANDU_CHACRAS_5901.png';

test('Chacras usa el nombre exacto en relevamiento y conserva la referencia histórica', () => {
  for (const locality of ['Paysandú Chacras', 'PAYSANDU_CHACRAS']) {
    const ref = { ...parcel, locality };
    assert.deepEqual(surveyFilenames(ref), [canonical]);
    assert.equal(selectSurvey([underscored, canonical], ref, ['png']).filename, canonical);
    assert.throws(() => selectSurvey([underscored], ref, ['png']), { code: 'IMAGE_NOT_FOUND' });
    assert.equal(selectHistorical([historical], ref).filename, historical);
  }
  assert.deepEqual(surveyFilenames({ ...parcel, locality: 'Paysandú' }), ['parcela_5901_PAYSANDU.png']);
  assert.deepEqual(surveyFilenames({ ...parcel, locality: 'Piedras Coloradas' }), [
    'parcela_5901_PIEDRAS COLORADAS.png', 'parcela_5901_PIEDRAS_COLORADAS.png',
  ]);
});

test('el catálogo y la descarga de Chacras leen únicamente el archivo con espacio', async () => {
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const files = new Map([[canonical, png], [underscored, Buffer.concat([png, Buffer.from([1])])]]);
  const requested = new Set();
  function readFile(filename) {
    requested.add(filename);
    if (!files.has(filename)) throw imageError('IMAGE_NOT_FOUND', 404);
    return files.get(filename);
  }
  const reader = {
    read: action => action({
      directory: async directory => directory,
      lstat: async file => ({ size: readFile(path.posix.basename(file)).length, mtime: 1 }),
      file: async (directory, filename) => ({ stat: { size: readFile(filename).length, mtime: 1 } }),
      download: async (directory, filename) => readFile(filename),
    }, 1024),
  };
  const index = { start() {}, lookup() { throw imageError('IMAGE_NOT_FOUND', 404); } };
  const provider = new SftpImages({}, reader, index);
  const survey = async () => (await provider.catalogue(parcel)).find(image => image.kind === 'survey');

  assert.match((await survey()).url, /^\/api\/parcel-image\/survey\?padCod=900900&v=/);
  const response = await provider.download('survey', parcel);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);

  files.delete(canonical);
  assert.equal((await survey()).unavailableCode, 'IMAGE_NOT_FOUND');
  await assert.rejects(provider.download('survey', parcel), { code: 'IMAGE_NOT_FOUND' });
  assert.deepEqual([...requested], [canonical]);
});
