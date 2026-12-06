/** Password-encrypted JSON archive. The passphrase never leaves the browser. */
const encoder = new TextEncoder();
const iterations = 600_000;
const base64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));

export async function encryptArchive(value: unknown, password: string): Promise<Blob> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
  const plain = encoder.encode(JSON.stringify(value));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
  // Check authentication and completeness before allowing a download.
  const recovered = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  if (new TextDecoder().decode(recovered) !== new TextDecoder().decode(plain)) throw new Error('Archive verification failed');
  return new Blob([JSON.stringify({ format: 'sizzle-encrypted-archive-v1', kdf: 'PBKDF2-SHA256', iterations, salt: base64(salt), iv: base64(iv), ciphertext: base64(new Uint8Array(ciphertext)) })], { type: 'application/json' });
}
