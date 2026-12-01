
const express = require('express');
const router = express.Router();

const controller = require('../controllers/extra-class.controller');

const {
    allowRoles
} = require('../middleware/auth.middleware');

// Teacher routes
router.post(
    '/requests',
    allowRoles('TEACHER'),
    controller.createRequest
);

router.get(
    '/my-requests',
    allowRoles('TEACHER'),
    controller.getMyRequests
);

// Admin routes
router.get(
    '/admin/requests',
    allowRoles('ADMIN'),
    controller.getAllRequests
);

router.put(
    '/admin/requests/:id/status',
    allowRoles('ADMIN'),
    controller.updateRequestStatus
);

router.post(
    '/availability',
    allowRoles('TEACHER'),
    controller.getAvailability
);

module.exports = router;
