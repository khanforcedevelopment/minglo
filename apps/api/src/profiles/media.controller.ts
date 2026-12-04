import { Controller, Get, HttpCode, Param, Put, Res } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { ApiExcludeController } from '@nestjs/swagger';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../common/app-error';
import { Req } from '../common/request-context';
import { StorageService } from './storage.service';

const notFound = () => new AppError(404, 'NOT_FOUND', 'Not found.');

/**
 * Signed upload/download endpoints for the `local` storage driver (development
 * and test only). With S3 the client talks to the bucket directly.
 */
@ApiExcludeController()
@Controller('v1/media')
export class MediaController {
  constructor(private readonly storage: StorageService) {}

  @Put('upload/:token')
  @HttpCode(204)
  @RouteConfig({ rateLimit: { max: 120, timeWindow: '10 minutes' } })
  async upload(@Param('token') token: string, @Req() req: FastifyRequest) {
    const grant = this.storage.verifyGrant(token, 'put');
    if (!grant) throw notFound();
    const body = req.body;
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw new AppError(400, 'EMPTY_UPLOAD', 'The file is empty.');
    }
    if (req.headers['content-type'] !== grant.ct) {
      throw new AppError(415, 'WRONG_CONTENT_TYPE', 'The file type does not match the upload.');
    }
    if (grant.sz !== undefined && body.length > grant.sz) {
      throw new AppError(413, 'UPLOAD_TOO_LARGE', 'The file is larger than expected.');
    }
    await this.storage.writeLocal(grant, body);
  }

  @Get('files/:token')
  async file(@Param('token') token: string, @Res() reply: FastifyReply) {
    const grant = this.storage.verifyGrant(token, 'get');
    const data = grant ? await this.storage.readLocal(grant) : null;
    if (!grant || !data) throw notFound();
    const type = grant.k.endsWith('.jpg')
      ? 'image/jpeg'
      : grant.k.endsWith('.mov')
        ? 'video/quicktime'
        : grant.k.endsWith('.mp4')
          ? 'video/mp4'
          : 'application/octet-stream';
    await reply
      .header('content-type', type)
      .header('cache-control', 'private, max-age=300')
      .header('x-content-type-options', 'nosniff')
      .send(data);
  }
}
