import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPrompt, chatEndpoint, requestRewrite } from '../public/rewrite.js';

test('uses the configured Chat Completions base path and rejects unsafe URL schemes', () => {
  assert.equal(chatEndpoint('https://example.com/v1/'), 'https://example.com/v1/chat/completions');
  assert.equal(chatEndpoint('https://example.com/v1/chat/completions/'), 'https://example.com/v1/chat/completions');
  assert.equal(chatEndpoint('http://127.0.0.1:9000/v1'), 'http://127.0.0.1:9000/v1/chat/completions');
  for (const url of ['http://example.com/v1', 'https://user:secret@example.com', 'https://example.com?key=secret']) {
    assert.throws(() => chatEndpoint(url));
  }
});

test('the copied prompt includes the chosen tone and transcript', () => {
  assert.match(buildPrompt(' امروز هوا خوب بود. ', 'formal'), /لحن رسمی[\s\S]+امروز هوا خوب بود\./);
  assert.match(buildPrompt('متن', '__proto__'), /لحن و واژگان/);
});

test('sends only instructions and text to the selected service and rejects redirects', async () => {
  const config = { baseURL: 'https://example.com/api', model: 'test-model', apiKey: 'example' };
  const signal = new AbortController().signal;
  assert.equal(await requestRewrite(config, ' متن اصلی ', 'natural', signal, async (url, options) => {
    assert.equal(url, 'https://example.com/api/chat/completions');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer example');
    assert.equal(options.signal, signal);
    const body = JSON.parse(options.body);
    assert.equal(body.model, config.model);
    assert.deepEqual(body.messages.map(x => x.role), ['system', 'user']);
    assert.equal(body.messages[1].content, 'متن اصلی');
    assert.match(body.messages[0].content, /فارسی روان/);
    return Response.json({ choices: [{ message: { content: ' متن بازنویسی ' } }] });
  }), 'متن بازنویسی');
});
