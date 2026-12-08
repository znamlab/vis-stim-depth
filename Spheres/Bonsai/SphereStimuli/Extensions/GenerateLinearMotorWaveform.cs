using Bonsai;
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Linq;
using System.Reactive.Linq;

[Combinator]
[Description("Generates a linear-ramp (constant acceleration) motor waveform serial message ('S ... E') of fixed total duration from a maximum speed in firmware steps per second, matching mousevr's generate_waveform_linear.m and normalise_waveform.m. A firmware step is whatever unit MotorMaxSpeedStepsPerSecond is expressed in (the speed sent as 255); its belt distance depends on the driver microstepping and the drive mechanics, so do not assume 200 steps per wheel revolution. Convert from belt speed upstream with a measured calibration (BeltDrive_calibration; MotorCmPerSecPerStep in SphereTubeBeltDrive).")]
[WorkflowElementCategory(ElementCategory.Transform)]
public class GenerateLinearMotorWaveform
{
    public GenerateLinearMotorWaveform()
    {
        AccelerationStepsPerSec2 = 60.0;
        DecelerationStepsPerSec2 = 180.0;
        TotalDurationSeconds = 10.0;
        SecondsPerPoint = 0.01;
        MotorMaxSpeedStepsPerSecond = 800.0;
        MaxWaveformPoints = 8192;
    }

    [Description("Constant acceleration slope during ramp-up, in firmware steps/s^2.")]
    public double AccelerationStepsPerSec2 { get; set; }

    [Description("Constant deceleration slope during ramp-down, in firmware steps/s^2.")]
    public double DecelerationStepsPerSec2 { get; set; }

    [Description("Total duration of the waveform in seconds, including ramp-up and ramp-down. The steady maximum-speed plateau fills whatever time the ramps leave, so it gets shorter at higher speeds.")]
    public double TotalDurationSeconds { get; set; }

    [Description("Time interval between waveform points in seconds (must match firmware SPEED_CHANGE_INTERVAL_US = 10000 us -> 0.01 s).")]
    public double SecondsPerPoint { get; set; }

    [Description("Firmware maximum speed in firmware steps per second, i.e. the speed sent as 255 (MotorControl.ino MAX_SPEED base of 800).")]
    public double MotorMaxSpeedStepsPerSecond { get; set; }

    [Description("Maximum number of points accepted by firmware (ACCELERATION_CURVE_MAX_POINTS = 8192).")]
    public int MaxWaveformPoints { get; set; }

    public IObservable<string> Process(IObservable<double> source)
    {
        return source.Select(BuildMessage);
    }

    public IObservable<string> Process(IObservable<float> source)
    {
        return source.Select(v => BuildMessage((double)v));
    }

    public IObservable<string> Process(IObservable<int> source)
    {
        return source.Select(v => BuildMessage((double)v));
    }

    private string BuildMessage(double maximumStepsPerSec)
    {
        if (maximumStepsPerSec < 0.0)
        {
            throw new ArgumentOutOfRangeException("maximumStepsPerSec", "Maximum speed must be non-negative.");
        }
        if (AccelerationStepsPerSec2 <= 0.0)
        {
            throw new ArgumentOutOfRangeException("AccelerationStepsPerSec2", "AccelerationStepsPerSec2 must be positive.");
        }
        if (DecelerationStepsPerSec2 <= 0.0)
        {
            throw new ArgumentOutOfRangeException("DecelerationStepsPerSec2", "DecelerationStepsPerSec2 must be positive.");
        }
        if (SecondsPerPoint <= 0.0)
        {
            throw new ArgumentOutOfRangeException("SecondsPerPoint", "SecondsPerPoint must be positive.");
        }
        if (TotalDurationSeconds <= 0.0)
        {
            throw new ArgumentOutOfRangeException("TotalDurationSeconds", "TotalDurationSeconds must be positive.");
        }
        if (MotorMaxSpeedStepsPerSecond <= 0.0)
        {
            throw new ArgumentOutOfRangeException("MotorMaxSpeedStepsPerSecond", "MotorMaxSpeedStepsPerSecond must be positive.");
        }
        if (maximumStepsPerSec > MotorMaxSpeedStepsPerSecond)
        {
            throw new ArgumentOutOfRangeException(
                "maximumStepsPerSec",
                string.Format("Requested speed {0:F2} steps/s exceeds motor max speed {1:F2} steps/s.", maximumStepsPerSec, MotorMaxSpeedStepsPerSecond));
        }

        var points = new List<byte>();
        if (maximumStepsPerSec == 0.0)
        {
            int zeroCount = Math.Max(1, (int)Math.Round(TotalDurationSeconds / SecondsPerPoint));
            for (int i = 0; i < zeroCount; i++)
            {
                points.Add(0);
            }
        }
        else
        {
            double rampUpSeconds = maximumStepsPerSec / AccelerationStepsPerSec2;
            int rampUpPoints = (int)Math.Round(rampUpSeconds / SecondsPerPoint);
            double rampDownSeconds = maximumStepsPerSec / DecelerationStepsPerSec2;
            int rampDownPoints = (int)Math.Round(rampDownSeconds / SecondsPerPoint);

            // The plateau takes whatever is left of the total duration once the
            // ramps are accounted for (the ramp-down always emits at least one point).
            int totalPoints = (int)Math.Round(TotalDurationSeconds / SecondsPerPoint);
            int steadyPoints = totalPoints - Math.Max(0, rampUpPoints) - Math.Max(1, rampDownPoints);
            if (steadyPoints < 0)
            {
                throw new InvalidOperationException(
                    string.Format(
                        "TotalDurationSeconds ({0:F2} s) is too short to reach {1:F2} steps/s: ramp-up takes {2:F2} s and ramp-down {3:F2} s.",
                        TotalDurationSeconds, maximumStepsPerSec, rampUpSeconds, rampDownSeconds));
            }

            if (rampUpPoints == 1)
            {
                points.Add(Normalise(maximumStepsPerSec));
            }
            else if (rampUpPoints > 1)
            {
                for (int i = 0; i < rampUpPoints; i++)
                {
                    double speed = maximumStepsPerSec * i / (rampUpPoints - 1);
                    points.Add(Normalise(speed));
                }
            }

            byte steadyValue = Normalise(maximumStepsPerSec);
            for (int i = 0; i < steadyPoints; i++)
            {
                points.Add(steadyValue);
            }

            if (rampDownPoints <= 1)
            {
                points.Add(0);
            }
            else
            {
                for (int i = 0; i < rampDownPoints; i++)
                {
                    double speed = maximumStepsPerSec * (rampDownPoints - 1 - i) / (rampDownPoints - 1);
                    points.Add(Normalise(speed));
                }
            }
        }

        if (points.Count == 0)
        {
            points.Add(0);
        }
        if (points.Count > MaxWaveformPoints)
        {
            throw new InvalidOperationException(
                string.Format("Waveform has {0} points, exceeding firmware limit of {1}.", points.Count, MaxWaveformPoints));
        }

        return "S " + string.Join(" ", points) + " E";
    }

    private byte Normalise(double stepsPerSec)
    {
        double scaled = 255.0 * (stepsPerSec / MotorMaxSpeedStepsPerSecond);
        int rounded = (int)Math.Round(scaled);
        if (rounded < 0) rounded = 0;
        if (rounded > 255) rounded = 255;
        return (byte)rounded;
    }
}
