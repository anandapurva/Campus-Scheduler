
const db = require('../config/db');
const TIME_SLOTS = require('../config/time-slots');

// --------------------------------------------------
// HELPERS
// --------------------------------------------------

const VALID_TYPES = ['L', 'T', 'P'];

function normalizeIds(values) {
    if (!Array.isArray(values)) return [];

    return [...new Set(
        values
            .map(Number)
            .filter(id => Number.isInteger(id) && id > 0)
    )];
}

function getWeekday(dateString) {
    const date = new Date(`${dateString}T12:00:00`);
    const days = [
        'Sunday', 'Monday', 'Tuesday',
        'Wednesday', 'Thursday', 'Friday', 'Saturday'
    ];

    return days[date.getDay()];
}

function getSelectedSlots(type, slotIds) {
    const slots = normalizeIds(slotIds).sort((a, b) => a - b);

    if (type === 'L' || type === 'T') {
        if (slots.length !== 1) return null;
    } else if (type === 'P') {
        if (
            slots.length !== 2 ||
            slots[1] !== slots[0] + 1
        ) {
            return null;
        }
    } else {
        return null;
    }

    const selected = slots.map(id =>
        TIME_SLOTS.find(slot => slot.id === id)
    );

    if (selected.some(slot => !slot)) return null;

    return selected;
}

async function getLoggedInFaculty(connection, userId) {
    const [rows] = await connection.query(
        `
        SELECT f.id AS faculty_table_id, f.name
        FROM users u
        INNER JOIN faculty f
            ON f.faculty_id = u.faculty_id
        WHERE u.id = ?
          AND u.role = 'TEACHER'
        LIMIT 1
        `,
        [userId]
    );

    return rows[0] || null;
}

async function getSubjectDetails(connection, subjectId) {
    const [rows] = await connection.query(
        `
        SELECT
            id,
            program_id,
            department_id,
            semester_id,
            course_type,
            practical_hours
        FROM subjects
        WHERE id = ?
          AND is_active = 1
        LIMIT 1
        `,
        [subjectId]
    );

    return rows[0] || null;
}

// --------------------------------------------------
// CHECK RESOURCE AVAILABILITY FOR ONE DATE + SLOT
// --------------------------------------------------

async function checkSlotAvailability(
    connection,
    {
        sessionId,
        date,
        weekday,
        slotId,
        facultyId,
        batchIds,
        roomIds,
        isElective,
        excludeRequestId = null
    }
) {
    // Weekly timetable room conflict.
    const [weeklyRoomConflicts] = await connection.query(
        `
        SELECT DISTINCT te.id
        FROM timetable_entries te
        LEFT JOIN timetable_entry_rooms ter
            ON ter.timetable_entry_id = te.id
        WHERE te.academic_session_id = ?
          AND te.day = ?
          AND te.slot_id = ?
          AND (
              te.room_id IN (?)
              OR ter.room_id IN (?)
          )
        LIMIT 1
        `,
        [sessionId, weekday, slotId, roomIds, roomIds]
    );

    if (weeklyRoomConflicts.length) {
        return {
            available: false,
            message: 'One or more selected rooms are occupied in the weekly timetable.'
        };
    }

    // Weekly timetable faculty conflict.
    const [weeklyFacultyConflicts] = await connection.query(
        `
        SELECT f.name
        FROM timetable_entry_faculty tef
        INNER JOIN timetable_entries te
            ON te.id = tef.timetable_entry_id
        INNER JOIN faculty f
            ON f.id = tef.faculty_id
        WHERE te.academic_session_id = ?
          AND te.day = ?
          AND te.slot_id = ?
          AND tef.faculty_id = ?
        LIMIT 1
        `,
        [sessionId, weekday, slotId, facultyId]
    );

    if (weeklyFacultyConflicts.length) {
        return {
            available: false,
            message: 'You already have a class in the weekly timetable during this slot.'
        };
    }

    // Weekly timetable batch conflict.
    // Elective/open elective classes do not lock batches.
    if (!isElective) {
        const [weeklyBatchConflicts] = await connection.query(
            `
            SELECT b.batch_code
            FROM timetable_entry_batches teb
            INNER JOIN timetable_entries te
                ON te.id = teb.timetable_entry_id
            INNER JOIN batches b
                ON b.id = teb.batch_id
            WHERE te.academic_session_id = ?
              AND te.day = ?
              AND te.slot_id = ?
              AND teb.batch_id IN (?)
            LIMIT 1
            `,
            [sessionId, weekday, slotId, batchIds]
        );

        if (weeklyBatchConflicts.length) {
            return {
                available: false,
                message: `Batch ${weeklyBatchConflicts[0].batch_code} is occupied in the weekly timetable.`
            };
        }
    }

    // Approved extra-class room conflicts on this actual date.
    const [extraRoomConflicts] = await connection.query(
        `
        SELECT ecr.id
        FROM extra_class_requests ecr
        INNER JOIN extra_class_request_slots ecs
            ON ecs.request_id = ecr.id
        INNER JOIN extra_class_request_rooms ecrm
            ON ecrm.request_id = ecr.id
        WHERE ecr.academic_session_id = ?
          AND ecr.request_date = ?
          AND ecr.status = 'APPROVED'
          AND ecs.slot_id = ?
          AND ecrm.room_id IN (?)
          AND (? IS NULL OR ecr.id <> ?)
        LIMIT 1
        `,
        [
            sessionId, date, slotId, roomIds,
            excludeRequestId, excludeRequestId
        ]
    );

    if (extraRoomConflicts.length) {
        return {
            available: false,
            message: 'One or more selected rooms are already booked for an approved extra class on this date.'
        };
    }

    // Approved extra-class faculty conflicts on this actual date.
    const [extraFacultyConflicts] = await connection.query(
        `
        SELECT ecr.id
        FROM extra_class_requests ecr
        INNER JOIN extra_class_request_slots ecs
            ON ecs.request_id = ecr.id
        WHERE ecr.academic_session_id = ?
          AND ecr.request_date = ?
          AND ecr.status = 'APPROVED'
          AND ecr.faculty_id = ?
          AND ecs.slot_id = ?
          AND (? IS NULL OR ecr.id <> ?)
        LIMIT 1
        `,
        [
            sessionId, date, facultyId, slotId,
            excludeRequestId, excludeRequestId
        ]
    );

    if (extraFacultyConflicts.length) {
        return {
            available: false,
            message: 'You already have an approved extra class during this slot.'
        };
    }

    // Approved extra-class batch conflicts.
    if (!isElective) {
        const [extraBatchConflicts] = await connection.query(
            `
            SELECT b.batch_code
            FROM extra_class_requests ecr
            INNER JOIN extra_class_request_slots ecs
                ON ecs.request_id = ecr.id
            INNER JOIN extra_class_request_batches ecb
                ON ecb.request_id = ecr.id
            INNER JOIN batches b
                ON b.id = ecb.batch_id
            WHERE ecr.academic_session_id = ?
              AND ecr.request_date = ?
              AND ecr.status = 'APPROVED'
              AND ecs.slot_id = ?
              AND ecb.batch_id IN (?)
              AND (? IS NULL OR ecr.id <> ?)
            LIMIT 1
            `,
            [
                sessionId, date, slotId, batchIds,
                excludeRequestId, excludeRequestId
            ]
        );

        if (extraBatchConflicts.length) {
            return {
                available: false,
                message: `Batch ${extraBatchConflicts[0].batch_code} already has an approved extra class during this slot.`
            };
        }
    }

    return { available: true };
}

// --------------------------------------------------
// VALIDATE REQUEST RESOURCES
// --------------------------------------------------

async function validateRequestResources(
    connection,
    request,
    excludeRequestId = null
) {
    const weekday = getWeekday(request.requestDate);

    for (const slot of request.slots) {
        const result = await checkSlotAvailability(
            connection,
            {
                sessionId: request.sessionId,
                date: request.requestDate,
                weekday,
                slotId: slot.id,
                facultyId: request.facultyId,
                batchIds: request.batchIds,
                roomIds: request.roomIds,
                isElective: request.isElective,
                excludeRequestId
            }
        );

        if (!result.available) return result;
    }

    return { available: true };
}

// --------------------------------------------------
// TEACHER: CREATE EXTRA-CLASS REQUEST
// POST /api/extra-class/requests
// --------------------------------------------------

exports.createRequest = async (req, res) => {
    const connection = await db.getConnection();

    try {
        if (req.user.role !== 'TEACHER') {
            return res.status(403).json({
                success: false,
                message: 'Only teachers can submit extra-class requests.'
            });
        }

        const {
            academicSessionId,
            programId,
            departmentId,
            semesterId,
            subjectId,
            requestDate,
            lectureType,
            slotIds,
            batchIds,
            roomIds,
            totalStudents
        } = req.body;

        const sessionId = Number(academicSessionId);
        const program = Number(programId);
        const department = Number(departmentId);
        const semester = Number(semesterId);
        const subject = Number(subjectId);
        const type = String(lectureType || '').toUpperCase();
        const batches = normalizeIds(batchIds);
        const rooms = normalizeIds(roomIds);
        const slots = getSelectedSlots(type, slotIds);
        const students = Number(totalStudents || 0);

        if (
            !sessionId || !program || !department ||
            !semester || !subject ||
            !requestDate ||
            !VALID_TYPES.includes(type)
        ) {
            return res.status(400).json({
                success: false,
                message: 'Please provide all required academic and request details.'
            });
        }

        if (!slots) {
            return res.status(400).json({
                success: false,
                message: type === 'P'
                    ? 'A practical must have exactly two consecutive slots.'
                    : 'A lecture or tutorial must have exactly one slot.'
            });
        }

        if (!batches.length) {
            return res.status(400).json({
                success: false,
                message: 'Select at least one batch.'
            });
        }

        if (!rooms.length) {
            return res.status(400).json({
                success: false,
                message: 'Select at least one room.'
            });
        }

        if (type !== 'P' && rooms.length !== 1) {
            return res.status(400).json({
                success: false,
                message: 'Lecture and tutorial requests must have exactly one room.'
            });
        }

        if (
            !Number.isInteger(students) ||
            students < 0
        ) {
            return res.status(400).json({
                success: false,
                message: 'Invalid total student count.'
            });
        }

        // Validate date format and reject past dates.
        if (
            !/^\d{4}-\d{2}-\d{2}$/.test(requestDate) ||
            Number.isNaN(Date.parse(`${requestDate}T00:00:00`))
        ) {
            return res.status(400).json({
                success: false,
                message: 'Invalid request date.'
            });
        }

        const requestedDate = new Date(`${requestDate}T00:00:00`);
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        if (requestedDate < today) {
            return res.status(400).json({
                success: false,
                message: 'You cannot request an extra class for a past date.'
            });
        }

        const weekday = getWeekday(requestDate);

        if (weekday === 'Sunday') {
            return res.status(400).json({
                success: false,
                message: 'Extra classes cannot be requested on Sunday.'
            });
        }

        await connection.beginTransaction();

        const faculty = await getLoggedInFaculty(
            connection,
            req.user.id
        );

        if (!faculty) {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: 'Your login account is not linked to a faculty record.'
            });
        }

        // Verify active academic session.
        const [sessionRows] = await connection.query(
            `
            SELECT id
            FROM academic_sessions
            WHERE id = ?
              AND is_active = 1
            LIMIT 1
            `,
            [sessionId]
        );

        if (!sessionRows.length) {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: 'Selected academic session is not active.'
            });
        }

        // Verify subject and academic mapping.
        const subjectDetails = await getSubjectDetails(
            connection,
            subject
        );

        if (
            !subjectDetails ||
            Number(subjectDetails.program_id) !== program ||
            Number(subjectDetails.semester_id) !== semester
        ) {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: 'Selected subject does not belong to the selected program and semester.'
            });
        }

        // The selected department must be mapped to this subject.
        const [departmentMapping] = await connection.query(
            `
            SELECT 1
            FROM subject_departments
            WHERE subject_id = ?
              AND department_id = ?
            LIMIT 1
            `,
            [subject, department]
        );

        if (!departmentMapping.length) {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: 'Selected department is not mapped to this subject.'
            });
        }

        // Verify selected batches.
        const [validBatches] = await connection.query(
            `
            SELECT id
            FROM batches
            WHERE id IN (?)
              AND is_active = 1
            `,
            [batches]
        );

        if (validBatches.length !== batches.length) {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: 'One or more selected batches are invalid or inactive.'
            });
        }

        // Verify selected rooms and their lecture type.
        const expectedRoomType = type;

        const [validRooms] = await connection.query(
            `
            SELECT id, capacity, room_type
            FROM rooms
            WHERE id IN (?)
            `,
            [rooms]
        );

        if (validRooms.length !== rooms.length) {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: 'One or more selected rooms do not exist.'
            });
        }

        if (validRooms.some(
            room => String(room.room_type).toUpperCase() !== expectedRoomType
        )) {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: 'Selected room type does not match the lecture type.'
            });
        }

        if (type !== 'P' && validRooms.length !== 1) {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: 'Only one room can be selected for a lecture or tutorial.'
            });
        }

        const combinedCapacity = validRooms.reduce(
            (sum, room) => sum + Number(room.capacity || 0),
            0
        );

        if (combinedCapacity < students) {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: 'Selected room capacity is insufficient for the total students.'
            });
        }

        const courseType = String(
            subjectDetails.course_type || ''
        ).trim().toUpperCase();

        const isElective = [
            'ELECTIVE',
            'OPEN_ELECTIVE'
        ].includes(courseType);

        const availability = await validateRequestResources(
            connection,
            {
                sessionId,
                requestDate,
                facultyId: faculty.faculty_table_id,
                batchIds: batches,
                roomIds: rooms,
                slots: slots.map(slot => ({ id: slot.id })),
                isElective
            }
        );

        if (!availability.available) {
            await connection.rollback();

            return res.status(409).json({
                success: false,
                message: availability.message
            });
        }

        // Save request. Pending requests do not reserve resources.
        const [insertResult] = await connection.query(
            `
            INSERT INTO extra_class_requests (
                academic_session_id,
                requested_by,
                faculty_id,
                program_id,
                department_id,
                semester_id,
                subject_id,
                request_date,
                lecture_type,
                total_students,
                status
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')
            `,
            [
                sessionId,
                req.user.id,
                faculty.faculty_table_id,
                program,
                department,
                semester,
                subject,
                requestDate,
                type,
                students
            ]
        );

        const requestId = insertResult.insertId;

        for (const batchId of batches) {
            await connection.query(
                `
                INSERT INTO extra_class_request_batches
                    (request_id, batch_id)
                VALUES (?, ?)
                `,
                [requestId, batchId]
            );
        }

        for (const slot of slots) {
            await connection.query(
                `
                INSERT INTO extra_class_request_slots
                    (request_id, slot_id, start_time, end_time)
                VALUES (?, ?, ?, ?)
                `,
                [
                    requestId,
                    slot.id,
                    `${slot.start}:00`,
                    `${slot.end}:00`
                ]
            );
        }

        for (const roomId of rooms) {
            await connection.query(
                `
                INSERT INTO extra_class_request_rooms
                    (request_id, room_id)
                VALUES (?, ?)
                `,
                [requestId, roomId]
            );
        }

        await connection.commit();

        return res.status(201).json({
            success: true,
            message: 'Extra-class request submitted successfully.',
            requestId
        });

    } catch (error) {
        try {
            await connection.rollback();
        } catch (rollbackError) {
            console.error('Extra-class rollback error:', rollbackError);
        }

        console.error('CREATE EXTRA-CLASS REQUEST ERROR:', error);

        return res.status(500).json({
            success: false,
            message: 'Failed to submit extra-class request.'
        });

    } finally {
        connection.release();
    }
};

// --------------------------------------------------
// TEACHER: GET OWN REQUESTS
// GET /api/extra-class/my-requests
// --------------------------------------------------

exports.getMyRequests = async (req, res) => {
    try {
        const [rows] = await db.query(
            `
            SELECT
                ecr.*,
                s.course_code,
                s.subject_name,
                p.program_name,
                d.name AS department_name,
                sem.semester_number,
                f.name AS faculty_name
            FROM extra_class_requests ecr
            INNER JOIN subjects s ON s.id = ecr.subject_id
            INNER JOIN programs p ON p.id = ecr.program_id
            INNER JOIN departments d ON d.id = ecr.department_id
            INNER JOIN semesters sem ON sem.id = ecr.semester_id
            INNER JOIN faculty f ON f.id = ecr.faculty_id
            WHERE ecr.requested_by = ?
            ORDER BY ecr.created_at DESC
            `,
            [req.user.id]
        );

        for (const request of rows) {
            const [slots] = await db.query(
                `
                SELECT slot_id, start_time, end_time
                FROM extra_class_request_slots
                WHERE request_id = ?
                ORDER BY slot_id
                `,
                [request.id]
            );

            const [batches] = await db.query(
                `
                SELECT b.id, b.batch_code
                FROM extra_class_request_batches ecb
                INNER JOIN batches b ON b.id = ecb.batch_id
                WHERE ecb.request_id = ?
                `,
                [request.id]
            );

            const [rooms] = await db.query(
                `
                SELECT r.id, r.room_name, r.room_id
                FROM extra_class_request_rooms ecrm
                INNER JOIN rooms r ON r.id = ecrm.room_id
                WHERE ecrm.request_id = ?
                `,
                [request.id]
            );

            request.slots = slots;
            request.batches = batches;
            request.rooms = rooms;
        }

        return res.json({
            success: true,
            requests: rows
        });

    } catch (error) {
        console.error('GET MY EXTRA-CLASS REQUESTS ERROR:', error);

        return res.status(500).json({
            success: false,
            message: 'Failed to load your extra-class requests.'
        });
    }
};

// --------------------------------------------------
// ADMIN: GET ALL REQUESTS
// GET /api/extra-class/admin/requests
// --------------------------------------------------

exports.getAllRequests = async (req, res) => {
    try {
        const [rows] = await db.query(
            `
            SELECT
                ecr.*,
                s.course_code,
                s.subject_name,
                p.program_name,
                d.name AS department_name,
                sem.semester_number,
                f.name AS faculty_name
            FROM extra_class_requests ecr
            INNER JOIN subjects s ON s.id = ecr.subject_id
            INNER JOIN programs p ON p.id = ecr.program_id
            INNER JOIN departments d ON d.id = ecr.department_id
            INNER JOIN semesters sem ON sem.id = ecr.semester_id
            INNER JOIN faculty f ON f.id = ecr.faculty_id
            ORDER BY
                CASE ecr.status
                    WHEN 'PENDING' THEN 0
                    WHEN 'APPROVED' THEN 1
                    ELSE 2
                END,
                ecr.created_at DESC
            `
        );

        for (const request of rows) {
            const [slots] = await db.query(
                `
                SELECT slot_id, start_time, end_time
                FROM extra_class_request_slots
                WHERE request_id = ?
                ORDER BY slot_id
                `,
                [request.id]
            );

            const [batches] = await db.query(
                `
                SELECT b.id, b.batch_code
                FROM extra_class_request_batches ecb
                INNER JOIN batches b ON b.id = ecb.batch_id
                WHERE ecb.request_id = ?
                `,
                [request.id]
            );

            const [rooms] = await db.query(
                `
                SELECT r.id, r.room_name, r.room_id
                FROM extra_class_request_rooms ecrm
                INNER JOIN rooms r ON r.id = ecrm.room_id
                WHERE ecrm.request_id = ?
                `,
                [request.id]
            );

            request.slots = slots;
            request.batches = batches;
            request.rooms = rooms;
        }

        return res.json({
            success: true,
            requests: rows
        });

    } catch (error) {
        console.error('GET ALL EXTRA-CLASS REQUESTS ERROR:', error);

        return res.status(500).json({
            success: false,
            message: 'Failed to load extra-class requests.'
        });
    }
};

// --------------------------------------------------
// ADMIN: APPROVE OR REJECT REQUEST
// PUT /api/extra-class/admin/requests/:id/status
// --------------------------------------------------

exports.updateRequestStatus = async (req, res) => {
    const connection = await db.getConnection();

    try {
        const requestId = Number(req.params.id);
        const status = String(req.body.status || '').toUpperCase();
        const remarks = String(req.body.remarks || '').trim();

        if (
            !Number.isInteger(requestId) ||
            requestId <= 0 ||
            !['APPROVED', 'REJECTED'].includes(status)
        ) {
            return res.status(400).json({
                success: false,
                message: 'Invalid request ID or status.'
            });
        }

        await connection.beginTransaction();

        // Lock the request row to prevent simultaneous decisions.
        const [requestRows] = await connection.query(
            `
            SELECT *
            FROM extra_class_requests
            WHERE id = ?
            FOR UPDATE
            `,
            [requestId]
        );

        if (!requestRows.length) {
            await connection.rollback();

            return res.status(404).json({
                success: false,
                message: 'Extra-class request not found.'
            });
        }

        const request = requestRows[0];

        if (request.status !== 'PENDING') {
            await connection.rollback();

            return res.status(409).json({
                success: false,
                message: 'This request has already been processed.'
            });
        }

        if (status === 'APPROVED') {
            const [slotRows] = await connection.query(
                `
                SELECT slot_id
                FROM extra_class_request_slots
                WHERE request_id = ?
                ORDER BY slot_id
                `,
                [requestId]
            );

            const [batchRows] = await connection.query(
                `
                SELECT batch_id
                FROM extra_class_request_batches
                WHERE request_id = ?
                `,
                [requestId]
            );

            const [roomRows] = await connection.query(
                `
                SELECT room_id
                FROM extra_class_request_rooms
                WHERE request_id = ?
                `,
                [requestId]
            );

            const [subjectRows] = await connection.query(
                `
                SELECT course_type
                FROM subjects
                WHERE id = ?
                `,
                [request.subject_id]
            );

            const courseType = String(
                subjectRows[0]?.course_type || ''
            ).trim().toUpperCase();

            const isElective = [
                'ELECTIVE',
                'OPEN_ELECTIVE'
            ].includes(courseType);

            const selectedSlots = getSelectedSlots(
                request.lecture_type,
                slotRows.map(row => row.slot_id)
            );

            if (
                !selectedSlots ||
                !batchRows.length ||
                !roomRows.length
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message: 'The saved request has invalid slot, batch or room details.'
                });
            }

            const availability = await validateRequestResources(
                connection,
                {
                    sessionId: request.academic_session_id,
                    requestDate: request.request_date instanceof Date
                        ? request.request_date.toISOString().slice(0, 10)
                        : String(request.request_date).slice(0, 10),
                    facultyId: request.faculty_id,
                    batchIds: batchRows.map(row => row.batch_id),
                    roomIds: roomRows.map(row => row.room_id),
                    slots: selectedSlots.map(slot => ({ id: slot.id })),
                    isElective
                },
                requestId
            );

            if (!availability.available) {
                await connection.rollback();

                return res.status(409).json({
                    success: false,
                    message: `Cannot approve request: ${availability.message}`
                });
            }
        }

        await connection.query(
            `
            UPDATE extra_class_requests
            SET
                status = ?,
                admin_id = ?,
                admin_remarks = ?
            WHERE id = ?
            `,
            [
                status,
                req.user.id,
                remarks || null,
                requestId
            ]
        );

        await connection.commit();

        return res.json({
            success: true,
            message: `Extra-class request ${status.toLowerCase()} successfully.`
        });

    } catch (error) {
        try {
            await connection.rollback();
        } catch (rollbackError) {
            console.error('Status update rollback error:', rollbackError);
        }

        console.error('UPDATE EXTRA-CLASS STATUS ERROR:', error);

        return res.status(500).json({
            success: false,
            message: 'Failed to update extra-class request.'
        });

    } finally {
        connection.release();
    }
};


// --------------------------------------------------
// HELPER: CHECK WEEKLY + APPROVED EXTRA CLASS
// FOR FACULTY AND BATCHES (WITHOUT ROOMS)
// --------------------------------------------------

async function checkFacultyBatchAvailability(
    connection,
    {
        sessionId,
        date,
        weekday,
        slotId,
        facultyId,
        batchIds,
        isElective
    }
) {
    // Faculty: existing weekly timetable.
    const [facultyWeekly] = await connection.query(
        `
        SELECT te.id
        FROM timetable_entry_faculty tef
        INNER JOIN timetable_entries te
            ON te.id = tef.timetable_entry_id
        WHERE te.academic_session_id = ?
          AND te.day = ?
          AND te.slot_id = ?
          AND tef.faculty_id = ?
        LIMIT 1
        `,
        [sessionId, weekday, slotId, facultyId]
    );

    if (facultyWeekly.length) {
        return {
            available: false,
            message: 'You have a regular class during this slot.'
        };
    }

    // Faculty: approved date-specific extra classes.
    const [facultyExtra] = await connection.query(
        `
        SELECT ecr.id
        FROM extra_class_requests ecr
        INNER JOIN extra_class_request_slots ecs
            ON ecs.request_id = ecr.id
        WHERE ecr.academic_session_id = ?
          AND ecr.request_date = ?
          AND ecr.status = 'APPROVED'
          AND ecr.faculty_id = ?
          AND ecs.slot_id = ?
        LIMIT 1
        `,
        [sessionId, date, facultyId, slotId]
    );

    if (facultyExtra.length) {
        return {
            available: false,
            message: 'You have an approved extra class during this slot.'
        };
    }

    // Batch conflicts: core subjects only.
    if (!isElective) {
        const [batchWeekly] = await connection.query(
            `
            SELECT b.batch_code
            FROM timetable_entry_batches teb
            INNER JOIN timetable_entries te
                ON te.id = teb.timetable_entry_id
            INNER JOIN batches b
                ON b.id = teb.batch_id
            WHERE te.academic_session_id = ?
              AND te.day = ?
              AND te.slot_id = ?
              AND teb.batch_id IN (?)
            LIMIT 1
            `,
            [sessionId, weekday, slotId, batchIds]
        );

        if (batchWeekly.length) {
            return {
                available: false,
                message: `Batch ${batchWeekly[0].batch_code} has a regular class during this slot.`
            };
        }

        const [batchExtra] = await connection.query(
            `
            SELECT b.batch_code
            FROM extra_class_requests ecr
            INNER JOIN extra_class_request_slots ecs
                ON ecs.request_id = ecr.id
            INNER JOIN extra_class_request_batches ecb
                ON ecb.request_id = ecr.id
            INNER JOIN batches b
                ON b.id = ecb.batch_id
            WHERE ecr.academic_session_id = ?
              AND ecr.request_date = ?
              AND ecr.status = 'APPROVED'
              AND ecs.slot_id = ?
              AND ecb.batch_id IN (?)
            LIMIT 1
            `,
            [sessionId, date, slotId, batchIds]
        );

        if (batchExtra.length) {
            return {
                available: false,
                message: `Batch ${batchExtra[0].batch_code} has an approved extra class during this slot.`
            };
        }
    }

    return { available: true };
}


// --------------------------------------------------
// HELPER: CHECK ROOM AVAILABILITY
// --------------------------------------------------

async function getAvailableRoomsForSlots(
    connection,
    {
        sessionId,
        date,
        weekday,
        slotIds,
        lectureType,
        totalStudents
    }
) {
    const [rooms] = await connection.query(
        `
        SELECT
            id,
            room_id,
            room_name,
            room_type,
            capacity,
            building,
            floor_no
        FROM rooms
        WHERE room_type = ?
        ORDER BY capacity ASC
        `,
        [lectureType]
    );

    const availableRooms = [];

    for (const room of rooms) {
        let freeForEverySlot = true;

        for (const slotId of slotIds) {
            const [weeklyConflict] = await connection.query(
                `
                SELECT te.id
                FROM timetable_entries te
                LEFT JOIN timetable_entry_rooms ter
                    ON ter.timetable_entry_id = te.id
                WHERE te.academic_session_id = ?
                  AND te.day = ?
                  AND te.slot_id = ?
                  AND (
                      te.room_id = ?
                      OR ter.room_id = ?
                  )
                LIMIT 1
                `,
                [
                    sessionId,
                    weekday,
                    slotId,
                    room.id,
                    room.id
                ]
            );

            const [extraConflict] = await connection.query(
                `
                SELECT ecr.id
                FROM extra_class_requests ecr
                INNER JOIN extra_class_request_slots ecs
                    ON ecs.request_id = ecr.id
                INNER JOIN extra_class_request_rooms ecrm
                    ON ecrm.request_id = ecr.id
                WHERE ecr.academic_session_id = ?
                  AND ecr.request_date = ?
                  AND ecr.status = 'APPROVED'
                  AND ecs.slot_id = ?
                  AND ecrm.room_id = ?
                LIMIT 1
                `,
                [sessionId, date, slotId, room.id]
            );

            if (weeklyConflict.length || extraConflict.length) {
                freeForEverySlot = false;
                break;
            }
        }

        if (freeForEverySlot) {
            availableRooms.push(room);
        }
    }

    if (lectureType !== 'P') {
        return availableRooms.filter(
            room => Number(room.capacity) >= totalStudents
        );
    }

    // Practical: multiple labs can be combined.
    // Return available labs; frontend checks combined capacity.
    return availableRooms;
}


// --------------------------------------------------
// TEACHER: CHECK EXTRA-CLASS AVAILABILITY
// POST /api/extra-class/availability
// --------------------------------------------------

exports.getAvailability = async (req, res) => {
    const connection = await db.getConnection();

    try {
        if (req.user.role !== 'TEACHER') {
            return res.status(403).json({
                success: false,
                message: 'Only teachers can check teacher availability.'
            });
        }

        const {
            academicSessionId,
            requestDate,
            lectureType,
            batchIds,
            totalStudents = 0,
            slotIds
        } = req.body;

        const sessionId = Number(academicSessionId);
        const type = String(lectureType || '').toUpperCase();
        const batches = normalizeIds(batchIds);
        const students = Number(totalStudents);

        if (
            !sessionId ||
            !requestDate ||
            !VALID_TYPES.includes(type) ||
            !batches.length ||
            !Number.isInteger(students) ||
            students < 0
        ) {
            return res.status(400).json({
                success: false,
                message: 'Invalid availability request details.'
            });
        }

        if (
            !/^\d{4}-\d{2}-\d{2}$/.test(requestDate) ||
            Number.isNaN(Date.parse(`${requestDate}T00:00:00`))
        ) {
            return res.status(400).json({
                success: false,
                message: 'Invalid date.'
            });
        }

        const weekday = getWeekday(requestDate);

        if (weekday === 'Sunday') {
            return res.status(400).json({
                success: false,
                message: 'Sunday is not available for extra classes.'
            });
        }

        const [sessionRows] = await connection.query(
            `
            SELECT id
            FROM academic_sessions
            WHERE id = ?
              AND is_active = 1
            LIMIT 1
            `,
            [sessionId]
        );

        if (!sessionRows.length) {
            return res.status(400).json({
                success: false,
                message: 'Academic session is not active.'
            });
        }

        const faculty = await getLoggedInFaculty(
            connection,
            req.user.id
        );

        if (!faculty) {
            return res.status(400).json({
                success: false,
                message: 'Your account is not linked to a faculty record.'
            });
        }

        // Validate selected batches.
        const [validBatches] = await connection.query(
            `
            SELECT id
            FROM batches
            WHERE id IN (?)
              AND is_active = 1
            `,
            [batches]
        );

        if (validBatches.length !== batches.length) {
            return res.status(400).json({
                success: false,
                message: 'One or more selected batches are invalid.'
            });
        }

        // Determine elective rule from the selected subject.
        // Subject ID is required for this check.
        const subjectId = Number(req.body.subjectId);

        if (!subjectId) {
            return res.status(400).json({
                success: false,
                message: 'Subject ID is required.'
            });
        }

        const subject = await getSubjectDetails(
            connection,
            subjectId
        );

        if (!subject) {
            return res.status(404).json({
                success: false,
                message: 'Subject not found or inactive.'
            });
        }

        const courseType = String(
            subject.course_type || ''
        ).trim().toUpperCase();

        const isElective = [
            'ELECTIVE',
            'OPEN_ELECTIVE'
        ].includes(courseType);

        // Mode 1: return available slots.
        if (!Array.isArray(slotIds) || slotIds.length === 0) {
            const availableSlots = [];

            for (const slot of TIME_SLOTS) {
                const result = await checkFacultyBatchAvailability(
                    connection,
                    {
                        sessionId,
                        date: requestDate,
                        weekday,
                        slotId: slot.id,
                        facultyId: faculty.faculty_table_id,
                        batchIds: batches,
                        isElective
                    }
                );

                if (result.available) {
                    availableSlots.push(slot);
                }
            }

            // Practical starts only where the next slot is also free.
            const practicalStarts = TIME_SLOTS.filter(slot => {
                const next = TIME_SLOTS.find(
                    item => item.id === slot.id + 1
                );

                return next &&
                    availableSlots.some(item => item.id === slot.id) &&
                    availableSlots.some(item => item.id === next.id);
            });

            return res.json({
                success: true,
                availableSlots,
                practicalStarts
            });
        }

        // Mode 2: return rooms available for selected slot(s).
        const selectedSlots = getSelectedSlots(type, slotIds);

        if (!selectedSlots) {
            return res.status(400).json({
                success: false,
                message: type === 'P'
                    ? 'Select exactly two consecutive slots for a practical.'
                    : 'Select exactly one slot for a lecture or tutorial.'
            });
        }

        // Verify faculty and batch availability for every selected slot.
        for (const slot of selectedSlots) {
            const result = await checkFacultyBatchAvailability(
                connection,
                {
                    sessionId,
                    date: requestDate,
                    weekday,
                    slotId: slot.id,
                    facultyId: faculty.faculty_table_id,
                    batchIds: batches,
                    isElective
                }
            );

            if (!result.available) {
                return res.status(409).json({
                    success: false,
                    message: result.message
                });
            }
        }

        const availableRooms = await getAvailableRoomsForSlots(
            connection,
            {
                sessionId,
                date: requestDate,
                weekday,
                slotIds: selectedSlots.map(slot => slot.id),
                lectureType: type,
                totalStudents: students
            }
        );

        return res.json({
            success: true,
            slots: selectedSlots,
            availableRooms,
            totalAvailableCapacity: availableRooms.reduce(
                (sum, room) => sum + Number(room.capacity || 0),
                0
            )
        });

    } catch (error) {
        console.error('EXTRA-CLASS AVAILABILITY ERROR:', error);

        return res.status(500).json({
            success: false,
            message: 'Failed to check extra-class availability.'
        });

    } finally {
        connection.release();
    }
};

