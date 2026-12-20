/**
 * A room password turns into two independent keys: one the server checks, one that
 * encrypts media. The server never sees the password or the encryption key, so it
 * cannot decrypt a call; it could only guess the password at PBKDF2 cost per try.
 */

// Slows down guessing for anyone holding the server's copy; 200k iterations keep trying
// a full saved-password pool (20) to a few seconds on a phone.
const ITERATIONS = 200_000;

const encoder = new TextEncoder();
const toBase64 = (buf: ArrayBuffer | Uint8Array) => {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
};

const fromBase64 = (b64: string): Uint8Array<ArrayBuffer> => {
    const binary = atob(b64);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
};

// Active call's media key kept in memory only so this client can seal it to an invited bot's
// X25519 public key. Cleared when leaving the call; never written to storage.
const activeRoomKeys = new Map<string, ArrayBuffer>();

export function setActiveRoomKey(roomId: string, key: ArrayBuffer): void {
    activeRoomKeys.set(roomId, key);
}

export function getActiveRoomKey(roomId: string): ArrayBuffer | undefined {
    return activeRoomKeys.get(roomId);
}

export function clearActiveRoomKey(roomId: string): void {
    activeRoomKeys.delete(roomId);
}

/**
 * Seals a room's 32-byte media key to a bot's X25519 public key so the server can relay
 * it without reading it. Format: base64(ephPub[32] || iv[12] || aesGcmCiphertext[48]).
 * The AAD binds the envelope to this room and bot so it cannot be replayed elsewhere.
 */
export async function sealRoomKey(roomKey: ArrayBuffer, botPublicKeyB64: string, roomId: string, botIdentity: string): Promise<string> {
    const botPubBytes = fromBase64(botPublicKeyB64);
    if (botPubBytes.length !== 32) throw new Error('Invalid bot public key');

    const eph = await crypto.subtle.generateKey({ name: 'X25519' }, false, ['deriveBits']) as CryptoKeyPair;
    const ephPub = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
    const botPubKey = await crypto.subtle.importKey('raw', botPubBytes, { name: 'X25519' }, false, []);
    const shared = await crypto.subtle.deriveBits({ name: 'X25519', public: botPubKey }, eph.privateKey, 256);

    const salt = new Uint8Array(64);
    salt.set(ephPub, 0);
    salt.set(botPubBytes, 32);
    const hkdfKey = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
    const wrapKey = await crypto.subtle.deriveKey(
        { name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode('lala bot room key') },
        hkdfKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt'],
    );

    const iv = crypto.getRandomValues(new Uint8Array(12));
    const aad = encoder.encode(`lala room key\0${roomId}\0${botIdentity}`);
    const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, wrapKey, roomKey));

    const envelope = new Uint8Array(ephPub.length + iv.length + ciphertext.length);
    envelope.set(ephPub, 0);
    envelope.set(iv, ephPub.length);
    envelope.set(ciphertext, ephPub.length + iv.length);
    return toBase64(envelope);
}

export function newRoomSalt(): string {
    return toBase64(crypto.getRandomValues(new Uint8Array(16)).buffer);
}

export interface RoomKeys {
    /** Sent to the server as proof of the password. */
    authKey: string;
    /** Media encryption key, stays on the client. */
    e2eeKey: ArrayBuffer;
}

export async function deriveRoomKeys(password: string, salt: string): Promise<RoomKeys> {
    const passwordKey = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
    const master = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations: ITERATIONS }, passwordKey, 256);
    const masterKey = await crypto.subtle.importKey('raw', master, 'HKDF', false, ['deriveBits']);
    const expand = (info: string) => crypto.subtle.deriveBits(
        { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: encoder.encode(info) }, masterKey, 256);
    const [auth, e2ee] = await Promise.all([expand('lala room auth'), expand('lala room e2ee')]);
    return { authKey: toBase64(auth), e2eeKey: e2ee };
}
