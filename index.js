import fetch from "node-fetch";
import { HttpsProxyAgent } from "https-proxy-agent";
import { SocksProxyAgent } from "socks-proxy-agent";
import fs from "fs";

const url = "https://paulkatema.org/vote.php";
const targetEntryIds = [567]; 

const baseDevices = JSON.parse(fs.readFileSync("./devices.json"));
const userAgents = JSON.parse(fs.readFileSync("./user_agents.json"));

function randomDeviceId() {
  const base = baseDevices[Math.floor(Math.random() * baseDevices.length)];
  const suffix = Math.random().toString(36).substring(2, 7);
  return `${base}-${suffix}`;
}

function getProxies() {
  const lines = fs.readFileSync("./proxies.txt", "utf-8")
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line.length > 0);
   return lines.map(ipport => {
    let protocol = "http";
    if (/:(1080|9990|8199|1100|1122|33333|44499|1452|8181|8888|9050|9058|9057|9056|9055|9054|9053|9052|9051|9059)$/.test(ipport)) {
      protocol = "socks5";
    } else if (/:(443|8443|8081|8082|8083|8084|8085|8086|8087|8088|8089|8090|8091|8092|8093|8094|8095|8096|8097|8098|8099)$/.test(ipport)) {
      protocol = "http";
    }
    return { url: `${protocol}://${ipport}`, protocol };
  });
}


function randomHeaders() {
  return {
    "Content-Type": "application/x-www-form-urlencoded",
    "User-Agent": userAgents[Math.floor(Math.random() * userAgents.length)]
  };
}

function loadProgress() {
  try {
    return JSON.parse(fs.readFileSync("./progress.json"));
  } catch {
    return {  lastProcessedProxy: null, votedProxies: []};
  }
}

function saveProgress(progress) {
  fs.writeFileSync("./progress.json", JSON.stringify(progress, null, 2));
}

async function sendVote(n, entryId, proxy) {
  const deviceId = randomDeviceId();
  const payload = new URLSearchParams({
    entry_id: entryId,
    device_id: deviceId
  });

  let agent;
  if (proxy.protocol === "http" || proxy.protocol === "https") {
    agent = new HttpsProxyAgent(proxy.url);
  } else if (proxy.protocol === "socks4" || proxy.protocol === "socks5") {
    agent = new SocksProxyAgent(proxy.url);
  } else {
    console.error(`Request #${n}: Unsupported proxy protocol (${proxy.protocol})`);
    return false;
  }

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: randomHeaders(),
      body: payload,
      agent
    });
    const text = await res.text();
    if (text.includes('"status":"success"')) {
      console.log(`Request #${n}: voted for ${entryId} with ${deviceId} via ${proxy.url} → response: ${text}`);
      return true;
    }
  } catch (err) {
    console.error(`Request #${n}: Proxy failed (${proxy.url}) - ${err.message}`);
  }
  return false;
}

console.log("Starting voting process...");

async function sendVoteWithProgress(n, entryId, proxy, votedProxies, saveProgressFn) {
  const success = await sendVote(n, entryId, proxy);
  if (success) {
    votedProxies.add(proxy.url);
  }
  saveProgressFn();
}

(async () => {
  const proxies = getProxies();
  let progress = loadProgress();
  let votedProxies = new Set(progress.votedProxies);
  let lastProcessedProxy = progress.lastProcessedProxy || null;
  let startIndex = 0;
  if (lastProcessedProxy) {
    startIndex = proxies.findIndex(p => p.url === lastProcessedProxy) + 1;
    if (startIndex < 0) startIndex = 0;
  }
  let running = true;

  process.on('SIGTERM', () => {
    running = false;
    saveProgress({ lastProcessedProxy, votedProxies: Array.from(votedProxies) });
    console.log('Progress saved on SIGTERM. Exiting...');
    process.exit(0);
  });
  process.on('SIGINT', () => {
    running = false;
    saveProgress({lastProcessedProxy, votedProxies: Array.from(votedProxies) });
    console.log('Progress saved on SIGINT. Exiting...');
    process.exit(0);
  });

  let batchSize = 100;
  let totalProcessed = 0;
  let anyVotes = false;
  for (let batchStart = startIndex; batchStart < proxies.length && running; batchStart += batchSize) {
    const batch = proxies.slice(batchStart, batchStart + batchSize);
    const batchToProcess = batch.filter(proxy => !votedProxies.has(proxy.url));
    if (batchToProcess.length === 0) continue;
    anyVotes = true;
    await Promise.all(batchToProcess.map((proxy, idx) => {
      const entryId = targetEntryIds[0];
      const n = totalProcessed + idx + 1;
      return sendVoteWithProgress(n, entryId, proxy, votedProxies, () => {
        lastProcessedProxy = proxy.url;
        saveProgress({ lastProcessedProxy, votedProxies: Array.from(votedProxies) });
      });
    }));
    totalProcessed += batchToProcess.length;
    if (!running) break;
  }
  if (!anyVotes) {
    console.log("No proxies left to process. All have already voted or been attempted.");
  } else {
    console.log("Voting process complete.");
  }5
})();
