<?php
/* /api/admin, /api/book and /api/eatapp on Bluehost (see .htaccess).

   Hands the request to the site's Node server code (hosting/bluehost/bridge.js)
   and sends back what it answers. The Node code is the same as on Vercel, so
   sign-in, roles, rate limits and every other check stay exactly as they are. */

define('TALISMAN', 1);
require __DIR__ . '/_lib.php';

$handlers = ['admin', 'book', 'eatapp'];
$h = isset($_GET['h']) ? $_GET['h'] : '';
if (!in_array($h, $handlers, true)) talisman_json(404, ['error' => 'Unknown request.']);

@set_time_limit(120);
$home = talisman_home();
$cfg = talisman_config();
$app = !empty($cfg['APP_DIR']) ? $cfg['APP_DIR'] : $home . '/talisman-app';
$node = !empty($cfg['NODE_BIN']) ? $cfg['NODE_BIN'] : $app . '/.node/bin/node';
$bridge = $app . '/hosting/bluehost/bridge.js';
if (!is_file($node) || !is_file($bridge)) {
  talisman_log('Missing Node or the app: ' . $node . ' / ' . $bridge);
  talisman_json(503, ['error' => 'The website’s server is being set up. Please try again in a few minutes.']);
}

$body = file_get_contents('php://input');
if (strlen($body) > 12 * 1024 * 1024) talisman_json(413, ['error' => 'That is too large.']);

// Request headers, lower-cased. Forwarding headers are dropped: the visitor's
// address comes from the server itself, so it cannot be faked.
$headers = [];
foreach ((function_exists('getallheaders') ? getallheaders() : []) as $k => $v) {
  $k = strtolower($k);
  if ($k === 'x-forwarded-for' || $k === 'x-real-ip' || strpos($k, 'x-vercel') === 0) continue;
  $headers[$k] = $v;
}
if (empty($headers['host']) && !empty($_SERVER['HTTP_HOST'])) $headers['host'] = $_SERVER['HTTP_HOST'];
if (empty($headers['content-type']) && !empty($_SERVER['CONTENT_TYPE'])) $headers['content-type'] = $_SERVER['CONTENT_TYPE'];

$meta = [
  'handler' => $h,
  'method' => $_SERVER['REQUEST_METHOD'],
  'url' => $_SERVER['REQUEST_URI'],
  'headers' => (object) $headers,
  'ip' => isset($_SERVER['REMOTE_ADDR']) ? $_SERVER['REMOTE_ADDR'] : 'unknown',
  'webroot' => dirname(__DIR__),
];

$logDir = $home . '/logs';
if (!is_dir($logDir)) @mkdir($logDir, 0700, true);
$env = [
  'HOME' => $home,
  'PATH' => dirname($node) . ':/usr/local/bin:/usr/bin:/bin',
  'NODE_ENV' => 'production',
  'TALISMAN_CONFIG' => getenv('TALISMAN_CONFIG') ?: $home . '/talisman-config.json',
];
$proc = proc_open([$node, '--max-old-space-size=384', $bridge], [
  0 => ['pipe', 'r'],
  1 => ['pipe', 'w'],
  2 => ['file', $logDir . '/talisman-api.log', 'a'],
], $pipes, $app, $env);
if (!is_resource($proc)) {
  talisman_log('Could not start Node.');
  talisman_json(503, ['error' => 'Something went wrong on our side. Please try again.']);
}
fwrite($pipes[0], json_encode($meta, JSON_UNESCAPED_SLASHES) . "\n");
for ($off = 0, $len = strlen($body); $off < $len; ) {
  $n = fwrite($pipes[0], substr($body, $off, 1 << 20));
  if ($n === false || $n === 0) break;
  $off += $n;
}
fclose($pipes[0]);
$out = stream_get_contents($pipes[1]);
fclose($pipes[1]);
$code = proc_close($proc);

$nl = strpos($out, "\n");
$res = $nl === false ? null : json_decode(substr($out, 0, $nl), true);
if (!$res) {
  talisman_log('No answer from Node (exit ' . $code . ').');
  talisman_json(500, ['error' => 'Something went wrong on our side. Please try again.']);
}

http_response_code((int) $res['status']);
header_remove('X-Powered-By');
foreach ($res['headers'] as $k => $v) {
  if (in_array($k, ['content-length', 'transfer-encoding', 'connection'], true)) continue;
  foreach ((array) $v as $i => $one) header($k . ': ' . $one, $i === 0 && $k !== 'set-cookie');
}
echo substr($out, $nl + 1);
