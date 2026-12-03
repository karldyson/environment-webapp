<?php
// JSON data for app.html: latest values, trends, min/max and graph series for
// every location, from Prometheus. Only the fixed queries below are run; the
// browser can't send its own PromQL.
//
//   api.php?range=24h|48h|7d           JSON (default 24h)
//   api.php?format=text                plain-text summary (default for curl/wget)

const RANGES = [
	'24h' => ['seconds' => 86400,  'step' => 300,  'step_str' => '5m'],
	'48h' => ['seconds' => 172800, 'step' => 600,  'step_str' => '10m'],
	'7d'  => ['seconds' => 604800, 'step' => 1800, 'step_str' => '30m'],
];
const STEADY = 0.2; // °C per hour either side of zero counts as steady

header('Cache-Control: no-store');

function fail(int $code, string $msg): void {
	http_response_code($code);
	header('Content-Type: application/json');
	echo json_encode(['error' => $msg]);
	exit;
}

// Settings live in config.php, which isn't in git: copy config.example.php.
if (!is_readable(__DIR__ . '/config.php')) {
	fail(500, 'config.php missing: copy config.example.php to config.php and edit it');
}
require __DIR__ . '/config.php';
if (!isset($config) || !is_array($config) || empty($config['prometheus'])) {
	fail(500, "config.php must set \$config['prometheus']");
}

$range = $_GET['range'] ?? '24h';
if (!isset(RANGES[$range])) {
	fail(400, 'range must be one of: ' . implode(', ', array_keys(RANGES)));
}
$r = RANGES[$range];

$format = $_GET['format'] ?? null;
if ($format === null) {
	$format = preg_match('/^(curl|Wget|libwww)/', $_SERVER['HTTP_USER_AGENT'] ?? '') ? 'text' : 'json';
}
if ($format !== 'json' && $format !== 'text') {
	fail(400, 'format must be json or text');
}

// GET a Prometheus API path; returns data.result, or throws.
// Uses the curl extension when it's loaded (it can speak HTTP/2, which some
// proxies insist on), otherwise PHP's built-in HTTP stream wrapper, which is
// all a plain http:// Prometheus needs.
function prom(string $path, array $params): array {
	global $config;
	$headers = ['Accept: application/json'];
	if (!empty($config['bearer_file'])) {
		$token = @file_get_contents($config['bearer_file']);
		if ($token === false) {
			throw new RuntimeException('cannot read bearer_file');
		}
		$headers[] = 'Authorization: Bearer ' . trim($token);
	}
	$url = rtrim($config['prometheus'], '/') . $path . '?' . http_build_query($params);
	if (function_exists('curl_init')) {
		$ch = curl_init($url);
		curl_setopt_array($ch, [
			CURLOPT_RETURNTRANSFER => true,
			CURLOPT_TIMEOUT => 5,
			CURLOPT_HTTPHEADER => $headers,
		]);
		$body = curl_exec($ch);
	} else {
		$ctx = stream_context_create(['http' => [
			'method' => 'GET',
			'timeout' => 5,
			'header' => implode("\r\n", $headers) . "\r\n",
			'ignore_errors' => true,
		]]);
		$body = @file_get_contents($url, false, $ctx);
	}
	if ($body === false) {
		throw new RuntimeException('Prometheus unreachable');
	}
	$json = json_decode($body, true);
	if (!is_array($json) || ($json['status'] ?? '') !== 'success') {
		throw new RuntimeException('Prometheus error: ' . ($json['error'] ?? 'bad response'));
	}
	return $json['data']['result'];
}

function num($v): ?float {
	if (!is_numeric($v)) return null; // "NaN", "+Inf" etc.
	$f = (float)$v;
	return is_finite($f) ? $f : null;
}

$now = time();
$by = 'max by (friendly_name, sensor_name)';
$instant = [
	'temperature' => "$by (temperature)",
	'humidity' => "$by (humidity)",
	'co2' => "$by (co2)",
	'dewpoint_margin' => "$by (temperature) - $by (sensor:dewpoint)",
	'trend' => "deriv($by (temperature)[15m:1m]) * 3600",
	'min' => "min_over_time($by (temperature)[$range:{$r['step_str']}])",
	'max' => "max_over_time($by (temperature)[$range:{$r['step_str']}])",
	'age' => "time() - $by (sensor_last_seen_timestamp)",
];
$series = ['temperature', 'humidity', 'co2'];

$skip = array_flip($config['skip_sensors'] ?? []);
$locs = [];
$loc = function (array $metric) use (&$locs, $skip) {
	$sensor = $metric['sensor_name'] ?? null;
	if ($sensor === null || isset($skip[$sensor])) return null;
	if (!isset($locs[$sensor])) {
		$locs[$sensor] = [
			'name' => $metric['friendly_name'] ?? $sensor,
			'sensor' => $sensor,
			'now' => [],
			'series' => [],
		];
	}
	return $sensor;
};

try {
	foreach ($instant as $key => $q) {
		foreach (prom('/api/v1/query', ['query' => $q, 'time' => $now]) as $res) {
			$s = $loc($res['metric']);
			$v = num($res['value'][1] ?? null);
			if ($s === null || $v === null) continue;
			if (in_array($key, ['temperature', 'humidity', 'co2', 'dewpoint_margin'], true)) {
				$locs[$s]['now'][$key] = $key === 'co2' ? (int)round($v) : round($v, 2);
			} else {
				$locs[$s][$key] = round($v, $key === 'age' ? 0 : 2);
			}
		}
	}
	foreach ($series as $m) {
		$res = prom('/api/v1/query_range', [
			'query' => "$by ($m)",
			'start' => $now - $r['seconds'],
			'end' => $now,
			'step' => $r['step'],
		]);
		foreach ($res as $row) {
			$s = $loc($row['metric']);
			if ($s === null) continue;
			$pts = [];
			foreach ($row['values'] as [$t, $v]) {
				$v = num($v);
				if ($v !== null) $pts[] = [(int)$t, round($v, 2)];
			}
			$locs[$s]['series'][$m] = $pts;
		}
	}
} catch (RuntimeException $e) {
	fail(502, $e->getMessage());
}

// Only list locations Prometheus has a current value for. One that just has
// old points in the graph range (e.g. a test unit, now gone) is left out; one
// that's gone quiet but is still exported shows, with its growing age.
$locs = array_filter($locs, fn ($l) => count($l['now']) > 0);

// Order: config 'order' first, then by display name.
$order = array_flip($config['order'] ?? []);
uasort($locs, function ($a, $b) use ($order) {
	$oa = $order[$a['sensor']] ?? PHP_INT_MAX;
	$ob = $order[$b['sensor']] ?? PHP_INT_MAX;
	return $oa <=> $ob ?: strcasecmp($a['name'], $b['name']);
});

foreach ($locs as &$l) {
	$t = $l['trend'] ?? null;
	$l['direction'] = $t === null ? null : ($t > STEADY ? 'rising' : ($t < -STEADY ? 'falling' : 'steady'));
	if (!$l['now']) $l['now'] = new stdClass(); // {} not [] in JSON
	if (!$l['series']) $l['series'] = new stdClass();
}
unset($l);

if ($format === 'text') {
	header('Content-Type: text/plain; charset=utf-8');
	$arrow = ['rising' => '⬆️', 'falling' => '⬇️', 'steady' => '➡️'];
	foreach ($locs as $l) {
		$n = (array)$l['now'];
		if (!isset($n['temperature'])) continue;
		printf("%s %5.1f °C %5.1f °C %5.1f °C - %s", $arrow[$l['direction']] ?? '  ',
			$l['min'] ?? NAN, $n['temperature'], $l['max'] ?? NAN, $l['name']);
		if (isset($n['humidity'])) printf(", %d%% RH", round($n['humidity']));
		if (isset($n['co2'])) printf(", %d ppm CO2", $n['co2']);
		echo "\n";
	}
	echo 'Fetched at ' . date('D M j G:i:s T Y', $now) . " (min/max over $range)\n";
	exit;
}

header('Content-Type: application/json');
echo json_encode([
	'generated' => $now,
	'range' => $range,
	'seconds' => $r['seconds'],
	'step' => $r['step'],
	'outside' => $config['outside'] ?? null,
	'grafana_url' => $config['grafana_url'] ?? null,
	'locations' => array_values($locs),
], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
