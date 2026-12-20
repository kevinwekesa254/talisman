<?php
/* Receives one video from the admin and saves it in assets/video/ (Bluehost).

   The admin first asks the server code for a pass (routes.videotoken in
   server/api.js). The pass is signed with SESSION_SECRET and names the
   file, its type and its size, works once, and runs out after 30 minutes.
   The video is checked from its first bytes, not its name. */

define('TALISMAN', 1);
require __DIR__ . '/_lib.php';

function fail_upload($status, $message) { talisman_json($status, ['error' => ['message' => $message]]); }

if ($_SERVER['REQUEST_METHOD'] !== 'PUT') fail_upload(405, 'PUT only.');

// Only from this site's own admin page.
if (!empty($_SERVER['HTTP_ORIGIN'])) {
  $o = parse_url($_SERVER['HTTP_ORIGIN'], PHP_URL_HOST) . (parse_url($_SERVER['HTTP_ORIGIN'], PHP_URL_PORT) ? ':' . parse_url($_SERVER['HTTP_ORIGIN'], PHP_URL_PORT) : '');
  if ($o !== $_SERVER['HTTP_HOST']) fail_upload(403, 'Blocked.');
}

$cfg = talisman_config();
$secret = isset($cfg['SESSION_SECRET']) ? (string) $cfg['SESSION_SECRET'] : '';
if ($secret === '') fail_upload(503, 'Video uploads are not set up yet.');

$t = isset($_GET['t']) ? (string) $_GET['t'] : '';
$parts = explode('.', $t);
if (count($parts) !== 2) fail_upload(403, 'The upload pass is not valid. Please try again.');
list($pass, $sig) = $parts;
if (!hash_equals(b64url_encode(hash_hmac('sha256', 'video:' . $pass, $secret, true)), $sig)) fail_upload(403, 'The upload pass is not valid. Please try again.');
$p = json_decode(b64url_decode($pass), true);
if (!$p || empty($p['x']) || $p['x'] < time()) fail_upload(403, 'The upload pass ran out. Please try again.');
$ext = isset($p['e']) ? $p['e'] : '';
if (!in_array($ext, ['mp4', 'webm', 'mov'], true)) fail_upload(400, 'Please upload an MP4 or WebM video.');
$max = min((int) $p['s'] + 1024, 200 * 1024 * 1024);
$base = preg_replace('/[^a-z0-9-]/', '', strtolower((string) $p['n'])) ?: 'video';

$dir = dirname(__DIR__) . '/assets/video';
if (!is_dir($dir) && !@mkdir($dir, 0755, true)) fail_upload(500, 'The video folder could not be made.');

// Each pass works once.
$usedDir = talisman_home() . '/logs/video-passes';
if (!is_dir($usedDir)) @mkdir($usedDir, 0700, true);
$used = $usedDir . '/' . hash('sha256', $sig);
if (file_exists($used)) fail_upload(403, 'That upload pass was already used. Please try again.');
@touch($used);
foreach (glob($usedDir . '/*') ?: [] as $f) if (filemtime($f) < time() - 3600) @unlink($f);

$tmp = $dir . '/.upload-' . bin2hex(random_bytes(8));
$in = fopen('php://input', 'rb');
$outF = fopen($tmp, 'wb');
if (!$in || !$outF) fail_upload(500, 'The video could not be saved.');
// Copy at most one byte more than allowed, so an oversized file is caught.
$size = stream_copy_to_stream($in, $outF, $max + 1);
if ($size === false) { fclose($outF); @unlink($tmp); fail_upload(500, 'The video could not be saved.'); }
if ($size > $max) { fclose($outF); @unlink($tmp); fail_upload(413, 'That video is larger than expected (or over 200 MB).'); }
$declared = isset($_SERVER['CONTENT_LENGTH']) ? (int) $_SERVER['CONTENT_LENGTH'] : -1;
if ($declared >= 0 && $size !== $declared) { fclose($outF); @unlink($tmp); fail_upload(400, 'The video did not arrive in full. Please try again.'); }
fclose($in); fclose($outF);
if ($size < 12) { @unlink($tmp); fail_upload(400, 'That file is empty.'); }

// What the file really is, from its first bytes.
$head = file_get_contents($tmp, false, null, 0, 12);
$isFtyp = substr($head, 4, 4) === 'ftyp';
$isWebm = substr($head, 0, 4) === "\x1A\x45\xDF\xA3";
$ok = ($ext === 'webm') ? $isWebm : $isFtyp;
if (!$ok) { @unlink($tmp); fail_upload(400, 'Please upload an MP4 or WebM video.'); }
if ($isFtyp) $ext = (substr($head, 8, 4) === 'qt  ') ? 'mov' : (($ext === 'mov') ? 'mov' : 'mp4');

$name = $base . '-' . bin2hex(random_bytes(3)) . '.' . $ext;
if (!@rename($tmp, $dir . '/' . $name)) { @unlink($tmp); fail_upload(500, 'The video could not be saved.'); }
@chmod($dir . '/' . $name, 0644);
talisman_log('Video uploaded by ' . (isset($p['u']) ? $p['u'] : '?') . ': ' . $name . ' (' . $size . ' bytes)');
talisman_json(200, ['url' => '/assets/video/' . $name]);
