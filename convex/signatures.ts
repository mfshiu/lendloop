const encoding = new TextEncoder();

function message(path: string, timestamp: string, payload: string) {
  return encoding.encode(`POST\n${path}\n${timestamp}\n${payload}`);
}

function key(secret: string, usage: KeyUsage) {
  return crypto.subtle.importKey("raw", encoding.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}

export async function signedRequest(path: string, payload: string, secret: string) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const mac = await crypto.subtle.sign("HMAC", await key(secret, "sign"), message(path, timestamp, payload));
  const signature = Array.from(new Uint8Array(mac), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return {
    method: "POST",
    headers: { "content-type": "application/json", "x-lendloop-timestamp": timestamp, "x-lendloop-signature": signature },
    body: JSON.stringify({ payload }),
  };
}

export async function validSignature(path: string, timestamp: string, signature: string, payload: string, secret: string) {
  if (!/^\d{10}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 ||
      !/^[\da-f]{64}$/.test(signature)) return false;
  const bytes = Uint8Array.from(signature.match(/.{2}/g)!, (pair) => Number.parseInt(pair, 16));
  return crypto.subtle.verify("HMAC", await key(secret, "verify"), bytes, message(path, timestamp, payload));
}
