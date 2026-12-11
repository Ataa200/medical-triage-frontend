<?php

header('Content-Type: application/json; charset=utf-8');

function failRequest($status, $message) {
    http_response_code($status);

    echo json_encode(
        ['error' => $message],
        JSON_UNESCAPED_UNICODE
    );

    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    header('Allow: POST');
    failRequest(405, 'الطلب يجب أن يكون POST.');
}

$data = json_decode(
    file_get_contents('php://input'),
    true
);

if (
    json_last_error() !== JSON_ERROR_NONE ||
    !is_array($data) ||
    !isset($data['question'], $data['answers']) ||
    !is_string($data['question']) ||
    trim($data['question']) === '' ||
    !is_array($data['answers'])
) {
    failRequest(422, 'السؤال وإجابات الترياج مطلوبة.');
}

if (!function_exists('curl_init')) {
    failRequest(500, 'إضافة PHP cURL غير مفعلة.');
}

$payload = json_encode([
    'question' => trim($data['question']),
    'answers' => (object) $data['answers']
], JSON_UNESCAPED_UNICODE);

$ch = curl_init('http://127.0.0.1:8000/assess');

curl_setopt_array($ch, [
    CURLOPT_POST => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => [
        'Content-Type: application/json',
        'Accept: application/json'
    ],
    CURLOPT_POSTFIELDS => $payload,
    CURLOPT_CONNECTTIMEOUT => 5,
    CURLOPT_TIMEOUT => 60
]);

$response = curl_exec($ch);
$status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);

if ($response === false) {
    curl_close($ch);
    failRequest(502, 'تعذر الاتصال بخدمة Python.');
}

curl_close($ch);

json_decode($response, true);

if (json_last_error() !== JSON_ERROR_NONE) {
    failRequest(502, 'خدمة Python لم تُرجع JSON صحيحًا.');
}

http_response_code($status ?: 502);
echo $response;