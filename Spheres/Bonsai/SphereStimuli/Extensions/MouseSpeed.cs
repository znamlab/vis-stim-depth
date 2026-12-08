using Bonsai;
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Reactive.Linq;

[Combinator]
[Description("Converts a running distance (e.g. Mouse Distance, in cm) into a speed (cm/s): " +
             "the change in distance over the last WindowSeconds, divided by the elapsed time measured when each sample arrives. " +
             "Accepts any numeric input. Emits one value per input sample. Does not depend on the encoder sample rate.")]
[WorkflowElementCategory(ElementCategory.Transform)]
public class MouseSpeed
{
    public MouseSpeed()
    {
        WindowSeconds = 0.1;
    }

    [Description("Length of the sliding window used to compute the speed, in seconds. Longer = smoother but slower to react.")]
    public double WindowSeconds { get; set; }

    public IObservable<double> Process<TSource>(IObservable<TSource> source)
    {
        return Observable.Defer(() =>
        {
            var samples = new Queue<KeyValuePair<long, double>>();
            var oldest = default(KeyValuePair<long, double>);
            var haveOldest = false;
            var ticksPerSecond = (double)Stopwatch.Frequency;
            return source
                .Select(input =>
                {
                    var value = Convert.ToDouble(input);
                    var now = Stopwatch.GetTimestamp();
                    var windowStart = now - (long)(WindowSeconds * ticksPerSecond);
                    samples.Enqueue(new KeyValuePair<long, double>(now, value));
                    // keep as reference the last sample at or before the window start
                    while (samples.Count > 0 && samples.Peek().Key <= windowStart)
                    {
                        oldest = samples.Dequeue();
                        haveOldest = true;
                    }

                    var reference = haveOldest ? oldest : samples.Peek();
                    var dt = (now - reference.Key) / ticksPerSecond;
                    return dt > 0.0 ? (value - reference.Value) / dt : double.NaN;
                })
                .Where(speed => !double.IsNaN(speed));
        });
    }
}
