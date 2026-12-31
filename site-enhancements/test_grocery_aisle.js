#!/usr/bin/env node
/**
 * Checks grocery aisle lookup: aliases, plurals, quantities, and multi-item lines.
 */
'use strict';

var fs = require('fs');
var path = require('path');
var grocery = require('./grocery.js');

var ROOT = path.resolve(__dirname, '..');
var AISLE_CONF = path.join(ROOT, 'config', 'aisle.conf');

function parseAisleConf(filePath) {
  var order = [];
  var byName = {};
  var aisle = 'other';
  fs.readFileSync(filePath, 'utf8')
    .split(/\r?\n/)
    .forEach(function (raw) {
      var line = raw.trim();
      var sec;
      if (!line || line.charAt(0) === '#') return;
      sec = line.match(/^\[([^\]]+)\]\s*$/);
      if (sec) {
        aisle = sec[1].trim().toLowerCase();
        if (order.indexOf(aisle) === -1) order.push(aisle);
        return;
      }
      line.split('|').forEach(function (alias) {
        var key = grocery.normalizeIngredientName(alias);
        if (key && !byName[key]) byName[key] = aisle;
      });
    });
  return { order: order, byName: byName };
}

function assertEqual(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(label + ': expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual));
  }
}

function assertDeepEqual(actual, expected, label) {
  var a = JSON.stringify(actual);
  var e = JSON.stringify(expected);
  if (a !== e) {
    throw new Error(label + ': expected ' + e + ', got ' + a);
  }
}

var parsed = parseAisleConf(AISLE_CONF);
var map = parsed.byName;
var failures = 0;
var passed = 0;

function check(label, fn) {
  try {
    fn();
    passed += 1;
  } catch (err) {
    failures += 1;
    console.error('FAIL ' + label);
    console.error('  ' + err.message);
  }
}

var reported = [
  ['Broccoli', 'produce'],
  ['Chocolate chips', 'dry goods and baking'],
  ['Cilantro', 'produce'],
  ['Fluff', 'dry goods and baking'],
  ['Gnocchi', 'dry goods and baking'],
  ['Ground turkey', 'meat and seafood'],
  ['Peppers', 'produce'],
  ['Salsa', 'canned and jarred'],
  ['Sweetened condensed milks', 'canned and jarred']
];

reported.forEach(function (pair) {
  check('reported item ' + pair[0], function () {
    assertEqual(grocery.lookupAisle(pair[0], map), pair[1], pair[0]);
  });
});

check('combined frozen line infers frozen', function () {
  assertEqual(
    grocery.inferAisle('Chicken nugget Kebab Potsticker', map),
    'frozen',
    'combined frozen line'
  );
});

check('combined frozen line splits into three items', function () {
  assertDeepEqual(
    grocery.splitManualGroceryItems('Chicken nugget Kebab Potsticker', map),
    ['Chicken nugget', 'Kebab', 'Potsticker'],
    'split frozen line'
  );
});

var generalized = [
  ['BROCCOLI', 'produce'],
  ['broccolis', 'produce'],
  ['cilantro', 'produce'],
  ['fresh cilantro', 'produce'],
  ['gnocchi', 'dry goods and baking'],
  ['potato gnocchi', 'dry goods and baking'],
  ['mini potato gnocchi', 'dry goods and baking'],
  ['ground turkey 4 lbs', 'meat and seafood'],
  ['4 lbs ground turkey', 'meat and seafood'],
  ['lean ground turkey', 'meat and seafood'],
  ['peppers', 'produce'],
  ['bell peppers', 'produce'],
  ['chocolate chip', 'dry goods and baking'],
  ['Chocolate Chips', 'dry goods and baking'],
  ['marshmallow fluff', 'dry goods and baking'],
  ['Fluff', 'dry goods and baking'],
  ['salsas', 'canned and jarred'],
  ['sweetened condensed milk', 'canned and jarred'],
  ['chicken nuggets', 'frozen'],
  ['potstickers', 'frozen'],
  ['kebabs', 'frozen'],
  ['basil', 'produce'],
  ['dried basil', 'spices'],
  ['oregano', 'spices'],
  ['thyme', 'spices'],
  ['quinoa', 'dry goods and baking'],
  ['cooked quinoa', 'dry goods and baking']
];

generalized.forEach(function (pair) {
  check('generalized ' + pair[0], function () {
    assertEqual(grocery.lookupAisle(pair[0], map), pair[1], pair[0]);
  });
});

var regressions = [
  ['onion', 'produce'],
  ['pepper', 'spices'],
  ['black pepper', 'spices'],
  ['bell pepper', 'produce'],
  ['poblano peppers', 'produce'],
  ['milk', 'dairy'],
  ['coconut milk', 'canned and jarred'],
  ['chicken', 'meat and seafood'],
  ['chicken broth', 'canned and jarred'],
  ['oil', 'oils and condiments'],
  ['olive oil', 'oils and condiments'],
  ['salt', 'spices'],
  ['butter', 'dairy'],
  ['flour', 'dry goods and baking'],
  ['tomato', 'produce'],
  ['diced tomatoes', 'canned and jarred'],
  ['frozen peas', 'frozen'],
  ['pico de gallo', 'oils and condiments']
];

regressions.forEach(function (pair) {
  check('regression ' + pair[0], function () {
    assertEqual(grocery.lookupAisle(pair[0], map), pair[1], pair[0]);
  });
});

Object.keys(map).forEach(function (key) {
  check('aisle.conf key ' + key, function () {
    assertEqual(grocery.lookupAisle(key, map), map[key], key);
    assertEqual(grocery.lookupAisle(key.toUpperCase(), map), map[key], key + ' uppercase');
  });
});

check('comma-separated items split', function () {
  assertDeepEqual(
    grocery.splitManualGroceryItems('Broccoli, Cilantro, Salsa', map),
    ['Broccoli', 'Cilantro', 'Salsa'],
    'comma split'
  );
});

check('and-separated items split', function () {
  assertDeepEqual(
    grocery.splitManualGroceryItems('broccoli and cilantro', map),
    ['broccoli', 'cilantro'],
    'and split'
  );
});

check('single known item is not split', function () {
  assertDeepEqual(
    grocery.splitManualGroceryItems('ground turkey', map),
    ['ground turkey'],
    'ground turkey stays one item'
  );
  assertDeepEqual(
    grocery.splitManualGroceryItems('chocolate chips', map),
    ['chocolate chips'],
    'chocolate chips stays one item'
  );
});

if (failures) {
  console.error(failures + ' failed, ' + passed + ' passed');
  process.exit(1);
}

console.log(passed + ' grocery aisle checks passed');
