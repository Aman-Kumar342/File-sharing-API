const express = require('express');
const multer = require('multer');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { pool } = require('../db');
const { getCurrentUserFromCookie } = require('../middleware/auth');
const { getRedisClient } = require('../redisClient');
const { uploadToS3, deleteS3Object, createPresignedUrl } = require('../s3');
const { logger } = require('../logger');
require('dotenv').config();

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });

const { S3_BUCKET_NAME, AWS_REGION } = process.env;

router.use(getCurrentUserFromCookie);

function getRedisKey(base, filterParam) {
  if (!filterParam) return null;
  if (filterParam === 'all') return `${String(base)}:all`;
  return `${String(base)}:filter:${require('crypto').createHash('md5').update(filterParam).digest('hex')}`;
}

async function getRedis(base, filterParam) {
  const client = await getRedisClient();
  const key = getRedisKey(base, filterParam);
  if (!key) return null;
  const exists = await client.exists(key);
  if (!exists) return null;
  const raw = await client.get(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (err) {
    logger.error(`Failed to parse redis value: ${err.message}`);
    return null;
  }
}

async function setRedis(base, filterParam, data) {
  const client = await getRedisClient();
  const key = getRedisKey(base, filterParam);
  if (!key) return;
  try {
    await client.setEx(key, 5 * 60, JSON.stringify(data));
  } catch (err) {
    throw new Error(`Error in storing value in redis ${err.message}`);
  }
}

async function deleteRedis(base) {
  const client = await getRedisClient();
  const pattern = `${String(base)}:*`;
  for await (const key of client.scanIterator({ MATCH: pattern })) {
    await client.del(key);
  }
}

async function getFilterParam(filename, fileExtension, contentType) {
  if (!filename && !contentType && !fileExtension) {
    return 'all';
  }
  return JSON.stringify({ filename, content_type: contentType, file_extension: fileExtension });
}

async function searchFiles(user, filename, fileExtension, contentType) {
  const filters = ['owner_id = $1'];
  const values = [user.id];
  let idx = 2;
  if (filename) {
    filters.push(`filename ILIKE $${idx}`);
    values.push(`%${filename}%`);
    idx += 1;
  }
  if (fileExtension) {
    filters.push(`file_extension = $${idx}`);
    values.push(fileExtension);
    idx += 1;
  }
  if (contentType) {
    filters.push(`content_type = $${idx}`);
    values.push(contentType);
    idx += 1;
  }
  const query = `SELECT id, filename, uploaded_at, updated_at, size, storage_path, content_type FROM file WHERE ${filters.join(' AND ')}`;
  const { rows } = await pool.query(query, values);
  const mapped = await Promise.all(
    rows.map(async (file) => {
      const accessUrl = await createPresignedUrl(file.storage_path, 3600);
      return {
        id: file.id,
        filename: file.filename,
        uploaded_at: file.uploaded_at,
        updated_at: file.updated_at,
        size: file.size,
        access_url: accessUrl,
        content_type: file.content_type,
      };
    })
  );
  return mapped;
}

router.get('/check-redis', async (req, res) => {
  try {
    const client = await getRedisClient();
    await client.set('test', 'test-successfull');
    const value = await client.get('test');
    return res.json({ result: value });
  } catch (err) {
    logger.error(`Error in /check-redis: ${err.message}`);
    return res.status(500).json({ detail: 'Error in check-redis endpoint.' });
  }
});

router.get('/files', async (req, res) => {
  const { filename, content_type: contentType, file_extension: fileExtension } = req.query;
  const user = req.user;

  const filterParam = await getFilterParam(filename, fileExtension, contentType);
  try {
    const cached = await getRedis(user.id, filterParam);
    if (cached) {
      return res.json(cached);
    }
    const responseFiles = await searchFiles(user, filename, fileExtension, contentType);
    if (responseFiles && responseFiles.length) {
      await setRedis(user.id, filterParam, responseFiles);
    }
    return res.json(responseFiles);
  } catch (err) {
    logger.error(`Error getting files: ${err.message}`);
    return res.status(500).json({ detail: `Error in getting the files. ${err.message}` });
  }
});

router.delete('/files', async (req, res) => {
  const user = req.user;
  try {
    const { rows: userFiles } = await pool.query('SELECT id, storage_path FROM file WHERE owner_id = $1', [user.id]);
    await pool.query('DELETE FROM file WHERE owner_id = $1', [user.id]);
    await deleteRedis(user.id);

    await Promise.all(
      userFiles.map(async (file) => {
        try {
          await deleteS3Object(file.storage_path);
        } catch (err) {
          logger.error(`Failed to delete S3 object ${file.storage_path}: ${err.message}`);
        }
      })
    );

    return res.json({ message: 'All your files have been deleted successfully.' });
  } catch (err) {
    logger.error(`fail to delete files ${err.message}`);
    return res.status(500).json({ detail: `fail to delete files ${err.message}` });
  }
});

router.post('/upload', upload.array('files'), async (req, res) => {
  const user = req.user;
  const files = req.files || [];
  const uploadedFilesDetails = [];

  for (const file of files) {
    const fileExtension = path.extname(file.originalname || '') || '';
    const s3ObjectKey = `${user.id}/${uuidv4()}${fileExtension}`;

    try {
      await uploadToS3(file.buffer, file.mimetype, s3ObjectKey);
      const s3Url = `https://${S3_BUCKET_NAME}.s3.${AWS_REGION}.amazonaws.com/${s3ObjectKey}`;
      const now = new Date();
      await pool.query(
        'INSERT INTO file (id, filename, uploaded_at, updated_at, storage_path, size, s3_url, content_type, file_extension, owner_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [uuidv4(), file.originalname, now, now, s3ObjectKey, file.size, s3Url, file.mimetype, fileExtension, user.id]
      );

      const userFiles = await searchFiles(user);
      const filterParam = await getFilterParam();
      await setRedis(user.id, filterParam, userFiles);
      await deleteRedis(user.id);

      uploadedFilesDetails.push({
        filename: file.originalname,
        uploaded_at: now,
        updated_at: now,
        size: file.size,
        s3_url: s3Url,
        content_type: file.mimetype,
      });
    } catch (err) {
      logger.error(`database upload error ${file.originalname}: ${err.message}`);
      try {
        await deleteS3Object(s3ObjectKey);
      } catch (deleteErr) {
        logger.error(`failed to delete orphaned s3 file: ${deleteErr.message}`);
      }
      return res.status(500).json({ detail: `Failed to save the metadata of file ${file.originalname}` });
    }
  }

  return res.status(201).json(uploadedFilesDetails);
});

router.delete('/', async (req, res) => {
  const user = req.user;
  try {
    const { rows: userFiles } = await pool.query('SELECT storage_path FROM file WHERE owner_id = $1', [user.id]);
    await pool.query('DELETE FROM file WHERE owner_id = $1', [user.id]);
    await pool.query('DELETE FROM "user" WHERE id = $1', [user.id]);
    await deleteRedis(user.id);

    await Promise.all(
      userFiles.map(async (file) => {
        try {
          await deleteS3Object(file.storage_path);
        } catch (err) {
          logger.error(`Failed to delete S3 object ${file.storage_path}: ${err.message}`);
        }
      })
    );

    res.clearCookie('access_token');
    return res.json({
      message: "Your account and all files have been deleted successfully. We're sorry to see you go!",
    });
  } catch (err) {
    logger.error(`failed to delete the user instance ${err.message}`);
    return res.status(500).json({ detail: `failed to delete the user instance ${err.message}` });
  }
});

module.exports = router;
