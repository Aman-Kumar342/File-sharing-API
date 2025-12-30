const { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { logger } = require('./logger');
require('dotenv').config();

const { AWS_REGION, S3_BUCKET_NAME } = process.env;

const s3Client = new S3Client({ region: AWS_REGION });

async function uploadToS3(buffer, contentType, key) {
  try {
    await s3Client.send(
      new PutObjectCommand({
        Bucket: S3_BUCKET_NAME,
        Key: key,
        Body: buffer,
        ContentType: contentType || 'application/octet-stream',
      })
    );
  } catch (err) {
    logger.error(`S3 upload error for ${key}: ${err.message}`);
    throw err;
  }
}

async function deleteS3Object(key) {
  try {
    await s3Client.send(new DeleteObjectCommand({ Bucket: S3_BUCKET_NAME, Key: key }));
    logger.info(`Deleted S3 object: ${key}`);
  } catch (err) {
    logger.error(`Failed to delete S3 object ${key}: ${err.message}`);
    throw err;
  }
}

async function createPresignedUrl(key, expiresIn = 3600) {
  try {
    const command = new GetObjectCommand({ Bucket: S3_BUCKET_NAME, Key: key });
    return await getSignedUrl(s3Client, command, { expiresIn });
  } catch (err) {
    logger.error(`Error generating presigned URL for ${key}: ${err.message}`);
    return null;
  }
}

module.exports = { s3Client, uploadToS3, deleteS3Object, createPresignedUrl };
