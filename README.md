# Avanevis (آوانویس)

Avanevis 2.1.2 transcribes Persian speech on-device. Record audio and stop, or choose an MP3, WAV or M4A file. You can edit and copy the transcript in the browser.

## Local transcription

The app uses the original TinyASR `en-fa` weights from commit [58acbfdf](https://github.com/dkaraush/tinyasr/tree/58acbfdfd73e31523f4d9ec80b9aae3c0e582f49). The WASM decoder uses only `fa`. Silero VAD finds speech regions in the finished recording.

The repository includes the gzip-compressed model (30,111,631 bytes, 34,619,127 bytes uncompressed), VAD and the WASM binary. They are served from the same origin as the app. After the first model load finishes, the interface and model can be reused offline while browser storage remains available.

TinyASR and its models are GPL-3.0-or-later. The [license](public/models/tinyasr/LICENSE.txt) and [corresponding engine source archive](public/models/tinyasr/tinyasr-source.tar.gz) are included. See the [upstream model attribution](https://github.com/dkaraush/tinyasr/blob/58acbfdfd73e31523f4d9ec80b9aae3c0e582f49/README.md#license). Review GPL obligations for the combined distribution before publishing it.

## Optional rewriting

In **تنظیمات**, enter an OpenAI-compatible Chat Completions base URL such as `https://provider.example/v1`, the model name and its API key if required. The provider must allow browser requests to that endpoint via CORS, including an `Authorization` header when used. The browser calls the provider directly. A base URL and a full `/chat/completions` URL are supported. URL and model are stored in the browser; the key is kept in memory for the current page.

Select the tone and choose **بازنویسی با AI** to send the current transcript. The suggestion is shown separately and can be accepted, dismissed, or reverted after applying. Audio never goes to the API. Use **کپی پرامپت** to use the same instructions and text with a tool of your choice.

## Static hosting

Serve the contents of `public/` over HTTPS with `index.html` as the directory index. Preserve relative paths, including `models/tinyasr/`. Serve the WASM file as `application/wasm`, the `.js` files as JavaScript, and the stored `.gz` model files as `application/gzip` without a `Content-Encoding: gzip` header. Use an HTTPS domain with service worker support for offline operation and microphone permissions.

For local testing, run `npm run dev` and open `http://localhost:4173`. Run `npm run check` for syntax and unit tests.
