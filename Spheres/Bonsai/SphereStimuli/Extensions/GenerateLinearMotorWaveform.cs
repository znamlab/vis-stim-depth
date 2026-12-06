using Bonsai;
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Linq;
using System.Reactive.Linq;

[Combinator]
[Description("Generates a linear-ramp (constant acceleration) motor waveform serial message ('S ... E') from a maximum speed in cm/s, matching mousevr's generate_waveform_linear.m and normalise_waveform.m.")]
[WorkflowElementCategory(ElementCategory.Transform)]
public class GenerateLinearMotorWaveform
{
    public GenerateLinearMotorWaveform()
    {
        AccelerationCmPerSec2 = 20.0;
        DecelerationCmPerSec2 = 60.0;
        SteadyDurationSeconds = 1.0;
        SecondsPerPoint = 0.01;
        MotorMaxSpeedStepsPerSecond = 800.0;
        StepsPerWheelRotation = 200.0;
        WheelDiameterCm = 21.0;
        MaxWaveformPoints = 8192;
    }

    [Description("Constant acceleration slope during ramp-up in cm/s^2 (stepper_control_steps.ino uses 100 steps/s^2 ~= 8.25 cm/s^2 at 21 cm wheel diameter).")]
    public double AccelerationCmPerSec2 { get; set; }

    [Description("Constant deceleration slope during ramp-down in cm/s^2 (stepper_control_steps.ino uses 300 steps/s^2 ~= 24.74 cm/s^2, i.e. 3x acceleration).")]
    public double DecelerationCmPerSec2 { get; set; }

    [Description("Duration of the steady maximum-speed plateau in seconds.")]
    public double SteadyDurationSeconds { get; set; }

    [Description("Time interval between waveform points in seconds (must match firmware SPEED_CHANGE_INTERVAL_US = 10000 us -> 0.01 s).")]
    public double SecondsPerPoint { get; set; }

    [Description("Firmware maximum speed in full steps per second (matches MotorControl.ino MAX_SPEED base of 800).")]
    public double MotorMaxSpeedStepsPerSecond { get; set; }

    [Description("Full steps per wheel/motor rotation (typically 200 for a 1.8 deg NEMA 17 stepper).")]
    public double StepsPerWheelRotation { get; set; }

    [Description("Wheel/drum diameter in cm (21.0 cm for radius 10.5 cm in speeds.py; 20.0 cm in mousevr DepthJudgement).")]
    public double WheelDiameterCm { get; set; }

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

    private string BuildMessage(double maximumCmPerSec)
    {
        if (maximumCmPerSec < 0.0)
        {
            throw new ArgumentOutOfRangeException("maximumCmPerSec", "Maximum speed must be non-negative.");
        }
        if (AccelerationCmPerSec2 <= 0.0)
        {
            throw new ArgumentOutOfRangeException("AccelerationCmPerSec2", "AccelerationCmPerSec2 must be positive.");
        }
        if (DecelerationCmPerSec2 <= 0.0)
        {
            throw new ArgumentOutOfRangeException("DecelerationCmPerSec2", "DecelerationCmPerSec2 must be positive.");
        }
        if (SecondsPerPoint <= 0.0)
        {
            throw new ArgumentOutOfRangeException("SecondsPerPoint", "SecondsPerPoint must be positive.");
        }
        if (SteadyDurationSeconds < 0.0)
        {
            throw new ArgumentOutOfRangeException("SteadyDurationSeconds", "SteadyDurationSeconds must be non-negative.");
        }
        if (MotorMaxSpeedStepsPerSecond <= 0.0 || StepsPerWheelRotation <= 0.0 || WheelDiameterCm <= 0.0)
        {
            throw new ArgumentOutOfRangeException("WheelDiameterCm", "Motor and wheel calibration parameters must be positive.");
        }

        double maxSpeedRotationsPerSec = MotorMaxSpeedStepsPerSecond / StepsPerWheelRotation;
        double wheelCircumferenceCm = WheelDiameterCm * Math.PI;
        double maxSpeedCmPerSec = wheelCircumferenceCm * maxSpeedRotationsPerSec;

        if (maximumCmPerSec > maxSpeedCmPerSec)
        {
            throw new ArgumentOutOfRangeException(
                "maximumCmPerSec",
                string.Format("Requested speed {0:F2} cm/s exceeds motor max speed {1:F2} cm/s.", maximumCmPerSec, maxSpeedCmPerSec));
        }

        var points = new List<byte>();
        if (maximumCmPerSec == 0.0)
        {
            int zeroCount = Math.Max(1, (int)Math.Round(SteadyDurationSeconds / SecondsPerPoint));
            for (int i = 0; i < zeroCount; i++)
            {
                points.Add(0);
            }
        }
        else
        {
            double rampUpSeconds = maximumCmPerSec / AccelerationCmPerSec2;
            int rampUpPoints = (int)Math.Round(rampUpSeconds / SecondsPerPoint);
            int steadyPoints = (int)Math.Round(SteadyDurationSeconds / SecondsPerPoint);
            double rampDownSeconds = maximumCmPerSec / DecelerationCmPerSec2;
            int rampDownPoints = (int)Math.Round(rampDownSeconds / SecondsPerPoint);

            if (rampUpPoints == 1)
            {
                points.Add(Normalise(maximumCmPerSec, maxSpeedCmPerSec));
            }
            else if (rampUpPoints > 1)
            {
                for (int i = 0; i < rampUpPoints; i++)
                {
                    double speedCmPerSec = maximumCmPerSec * i / (rampUpPoints - 1);
                    points.Add(Normalise(speedCmPerSec, maxSpeedCmPerSec));
                }
            }

            byte steadyValue = Normalise(maximumCmPerSec, maxSpeedCmPerSec);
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
                    double speedCmPerSec = maximumCmPerSec * (rampDownPoints - 1 - i) / (rampDownPoints - 1);
                    points.Add(Normalise(speedCmPerSec, maxSpeedCmPerSec));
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

    private static byte Normalise(double speedCmPerSec, double maxSpeedCmPerSec)
    {
        double scaled = 255.0 * (speedCmPerSec / maxSpeedCmPerSec);
        int rounded = (int)Math.Round(scaled);
        if (rounded < 0) rounded = 0;
        if (rounded > 255) rounded = 255;
        return (byte)rounded;
    }
}
