using Bonsai;
using System;
using System.ComponentModel;
using System.Reactive.Linq;

[Combinator]
[Description("Delays each value by its own duration: the input is a pair (value, seconds) and the value is emitted that many seconds later. Unlike Delay with a mapped DueTime, the duration travels with the value, so there is no race between the mapping and the first element. Negative durations emit immediately.")]
[WorkflowElementCategory(ElementCategory.Combinator)]
public class DelayBySeconds
{
    public IObservable<TSource> Process<TSource>(IObservable<Tuple<TSource, double>> source)
    {
        return source.SelectMany(x => Observable
            .Timer(TimeSpan.FromSeconds(Math.Max(0.0, x.Item2)))
            .Select(_ => x.Item1));
    }
}
