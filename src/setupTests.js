import '@testing-library/jest-dom';
import { TextDecoder, TextEncoder } from 'util';

// This 55-test jsdom integration suite occasionally trips Jest's 5s default
// deadline under full-suite load (each affected test passes in isolation in
// <1s). 15s matches the suite's slowest explicit budget.
jest.setTimeout(15000);

// jsdom (Jest 27) does not ship these, but react-router v7 requires them.
if (!global.TextEncoder) {
  global.TextEncoder = TextEncoder;
}

if (!global.TextDecoder) {
  global.TextDecoder = TextDecoder;
}
