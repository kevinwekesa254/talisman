<?php
/* Shared by run.php and video-upload.php: where things live on the server.

   ~/talisman-app/          the site's code (deployed by GitHub Actions)
   ~/talisman-app/.node/    Node.js, installed by the first deploy
   ~/talisman-config.json   secrets and database details (never in git)
   ~/logs/talisman-api.log  errors from the server code
   this folder's parent     the public website (public_html/thetalismanrestaurant) */

if (!defined('TALISMAN')) { http_response_code(404); exit; }

function talisman_home() {
  static $home = null;
  if ($home !== null) return $home;
  // public_html/<site>/api -> the folder above that holds talisman-app
  $d = __DIR__;
  for ($i = 0; $i < 5; $i++) { $d = dirname($d); if (is_dir($d . '/talisman-app')) return $home = $d; }
  if (function_exists('posix_getpwuid') && function_exists('posix_geteuid')) {
    $pw = posix_getpwuid(posix_geteuid());
    if ($pw && !empty($pw['dir']) && is_dir($pw['dir'])) return $home = $pw['dir'];
  }
  $h = getenv('HOME');
  return $home = ($h && is_dir($h)) ? $h : dirname(__DIR__, 3);
}

function talisman_config() {
  static $cfg = null;
  if ($cfg !== null) return $cfg;
  $file = getenv('TALISMAN_CONFIG') ?: talisman_home() . '/talisman-config.json';
  $cfg = is_readable($file) ? (json_decode(file_get_contents($file), true) ?: []) : [];
  return $cfg;
}

function talisman_json($status, $data) {
  http_response_code($status);
  header('Content-Type: application/json');
  header('Cache-Control: no-store');
  header('X-Content-Type-Options: nosniff');
  echo json_encode($data);
  exit;
}

function talisman_log($msg) {
  $dir = talisman_home() . '/logs';
  if (!is_dir($dir)) @mkdir($dir, 0700, true);
  @file_put_contents($dir . '/talisman-api.log', '[' . gmdate('c') . '] ' . $msg . "\n", FILE_APPEND);
}

function b64url_decode($s) { return base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4)); }
function b64url_encode($s) { return rtrim(strtr(base64_encode($s), '+/', '-_'), '='); }
