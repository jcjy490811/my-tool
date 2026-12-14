import { createWorker } from 'tesseract.js';

const worker = await createWorker('eng');

const result = await worker.recognize('sample.png');

console.log('CAPTCHA: ' + result.data.text);

await worker.terminate();
