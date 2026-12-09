// Must be imported first (top of root layout).
import { install } from 'react-native-quick-crypto';
import { Buffer } from 'buffer';

install();

if (!(globalThis as any).Buffer) {
  (globalThis as any).Buffer = Buffer;
}

