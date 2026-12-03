<?php
// Example settings for environment-webapp.
//
// Copy this file to config.php (which git ignores) and edit that copy:
//
//   cp config.example.php config.php
//
// api.php won't run without config.php.

$config = [
	// The Prometheus that scrapes prometheus_temperatured. Required.
	// 9090 is Prometheus's default port; use the URL api.php can reach it on.
	'prometheus' => 'http://localhost:9090',

	// Optional: a file holding a bearer token to send to Prometheus, if it's
	// behind something that needs one. Keep the file outside the web root.
	'bearer_file' => null,

	// Locations (the sensor_name label) to leave out.
	'skip_sensors' => ['DefaultSensorName'],

	// The sensor_name shown large at the top.
	'outside' => 'Outside',

	// Optional display order (sensor_names); anything not listed follows,
	// alphabetically.
	'order' => [],

	// Optional link in the footer, e.g. to the exporter's Grafana
	// "Environment" dashboard.
	'grafana_url' => null,
	// 'grafana_url' => 'https://grafana.example.com/d/temperatured-environment/environment',
];
