import { generateKeyPairSync } from 'crypto';
import { generateSecret, hashSecret } from './lib/secrets';

/**
 * Makes a credential (and an optional X25519 key pair for password rooms) for a bot
 * account: `node dist/bot-secret.js <key>`, where key is the bot's entry under `bots:`
 * in lala.yaml. In the container:
 * `docker compose exec api node dist/bot-secret.js radio`.
 */
const key = process.argv[2] ?? '';
if (!/^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/.test(key)) {
    console.error('Usage: node dist/bot-secret.js <bot key, lowercase letters, digits and dashes>');
    process.exit(2);
}

const secret = generateSecret();
const { publicKey, privateKey } = generateKeyPairSync('x25519');
const publicKeyB64 = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
const privateKeyB64 = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32).toString('base64');

hashSecret(secret).then((hash) => {
    console.log(`Credential for the bot (shown only now; send it as "Authorization: Bearer <credential>"):\n\n  ${key}.${secret}\n`);
    console.log(`For password rooms, also give the bot this private key (keep it secret):\n\n  LALA_BOT_PRIVATE_KEY=${privateKeyB64}\n`);
    console.log(`In lala.yaml:\n\nbots:\n  ${key}:\n    secret: "${hash}"\n    publicKey: "${publicKeyB64}" # optional, for password rooms\n`);
}, (err) => {
    console.error(err);
    process.exit(1);
});
