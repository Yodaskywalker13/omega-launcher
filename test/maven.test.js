const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const {
  mavenPath, mavenKey, mavenKeyFromPath,
} = require('../src/runtime');

test('mavenPath monta o caminho com classifier', () => {
  assert.strictEqual(
    mavenPath('org.lwjgl:lwjgl:3.3.3:natives-linux'),
    path.join('org', 'lwjgl', 'lwjgl', '3.3.3', 'lwjgl-3.3.3-natives-linux.jar'),
  );
});

test('mavenPath monta o caminho sem classifier', () => {
  assert.strictEqual(
    mavenPath('com.example:demo:1.2.3'),
    path.join('com', 'example', 'demo', '1.2.3', 'demo-1.2.3.jar'),
  );
});

test('mavenKey ignora a versão', () => {
  assert.strictEqual(
    mavenKey('org.lwjgl:lwjgl:3.3.3:natives-linux'),
    'org.lwjgl:lwjgl:natives-linux',
  );
  assert.strictEqual(mavenKey('com.example:demo:1.2.3'), 'com.example:demo:');
});

test('mavenKeyFromPath deriva group:artifact:', () => {
  assert.strictEqual(
    mavenKeyFromPath('org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3.jar'),
    'org.lwjgl:lwjgl:',
  );
});
