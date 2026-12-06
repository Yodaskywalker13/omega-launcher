// EventEmitter compartilhado entre os módulos do runtime e a interface.
const { EventEmitter } = require('events');

const events = new EventEmitter();

module.exports = { events };
