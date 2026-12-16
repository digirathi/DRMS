'use strict';

const { startServer } = require('./server');

// Hostinger loads the entry file as a module and expects it to start listening.
process.env.HRMS_HOSTINGER = '1';
startServer();
