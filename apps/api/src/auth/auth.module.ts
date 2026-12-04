import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { OtpService } from './otp.service';
import { SecondFactorService } from './second-factor.service';
import { TokenService } from './token.service';

@Module({
  controllers: [AuthController],
  providers: [AuthService, OtpService, TokenService, SecondFactorService],
  exports: [TokenService, OtpService, SecondFactorService],
})
export class AuthModule {}
