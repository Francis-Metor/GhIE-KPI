const test = require('node:test');
const assert = require('node:assert/strict');
const { IndexImage } = require('../../models');
const indexImageService = require('../../services/index-image.service');

test('public index images are returned in display order with only public fields', async () => {
  const images = [{ url: 'https://blob.test/image.jpg', label: 'Chapter', order: 0 }];
  let sort;
  let projection;
  test.mock.method(IndexImage, 'find', () => ({
    sort(value) { sort = value; return this; },
    select(value) { projection = value; return this; },
    lean: async () => images,
  }));
  try {
    assert.deepEqual(await indexImageService.listPublicIndexImages(), images);
    assert.deepEqual(sort, { order: 1 });
    assert.equal(projection, 'url label order');
  } finally {
    test.mock.restoreAll();
  }
});
