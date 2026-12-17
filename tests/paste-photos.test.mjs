import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pastedPhotos, appendPhotos, hasClipboardPhotos } from '../src/paste-photos.ts';
const photo = () => new File(['screenshot'], 'image.png', { type: 'image/png' });
const item = (file) => ({ kind: 'file', type: file.type, getAsFile: () => file });
test('clipboard text is left alone and image files receive distinct screenshot names', () => {
  assert.deepEqual(pastedPhotos([{ kind: 'string', type: 'text/plain' }]), []);
  const files = pastedPhotos([item(photo()), item(photo())]);
  assert.equal(files.length, 2);
  assert.equal(files[0].type, 'image/png');
  assert.equal(files[0].size, photo().size);
  assert.match(files[0].name, /^Screenshot-.*\.png$/);
  assert.notEqual(files[0].name, files[1].name);
});
test('unsupported and excessive images leave the original draft intact', () => {
  const original = [photo()];
  assert.throws(() => appendPhotos(original, [new File(['x'],'a.gif',{type:'image/gif'})]));
  assert.equal(original.length,1);
  assert.throws(() => appendPhotos(original, Array.from({length:5},photo)));
  assert.equal(appendPhotos(original,[photo()]).length,2);
  assert.equal(original.length,1);
  assert.throws(() => appendPhotos([], [new File([new Uint8Array(5*1024*1024+1)],'large.png',{type:'image/png'})]));
});

test('plain text and non-image clipboard files do not intercept normal pasting', () => {
  const textItem = { kind: 'string', type: 'text/plain' };
  const document = new File(['hello'], 'document.txt', { type: 'text/plain' });
  assert.equal(hasClipboardPhotos({ items: [textItem], files: [] }), false);
  assert.equal(hasClipboardPhotos({ items: [item(document)], files: [document] }), false);
  assert.equal(hasClipboardPhotos({ items: [textItem, item(photo())], files: [] }), true);
});
test('clipboard files are supported without duplicating images from both lists', () => {
  const screenshot = photo();
  assert.equal(hasClipboardPhotos({ items: [], files: [screenshot] }), true);
  assert.equal(pastedPhotos([], [screenshot]).length, 1);
  assert.equal(pastedPhotos([item(screenshot)], [screenshot]).length, 1);
  assert.equal(pastedPhotos([{ kind: 'file', type: 'image/png', getAsFile: () => null }], [screenshot]).length, 1);
});
test('pasted screenshots can be combined with picked photos up to the existing limit', () => {
  const picked = new File(['picked'], 'existing.jpg', { type: 'image/jpeg' });
  const webp = new File(['screenshot'], 'image.webp', { type: 'image/webp' });
  const additions = pastedPhotos([item(webp), item(photo()), item(photo()), item(photo())]);
  const attachments = appendPhotos([picked], additions);
  assert.equal(attachments.length, 5);
  assert.equal(attachments[0], picked);
  assert.match(attachments[1].name, /\.webp$/);
  assert.equal(attachments[1].type, 'image/webp');
  assert.throws(() => appendPhotos(attachments, pastedPhotos([item(photo())])));
  assert.equal(attachments.length, 5);
});
